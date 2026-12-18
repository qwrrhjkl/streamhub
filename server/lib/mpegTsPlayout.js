'use strict';

const { TS_PACKET_SIZE, timestampFields, unwrapNear } = require('./mpegTsTimeline');
const { MpegTsVideoBoundaryTracker } = require('./mpegTsSwitchGate');

// An encoder refresh can only take over an exclusive input after it has been
// released. Reserve an upcoming, independently decodable program frame so the
// still encoder can start while the earlier frames are still being delivered.
function pictureFromTs(data, videoPid) {
  const parts = [];
  for (let i = 0; i + TS_PACKET_SIZE <= data.length; i += TS_PACKET_SIZE) {
    const p = data.subarray(i, i + TS_PACKET_SIZE);
    if (((p[1] & 31) << 8 | p[2]) !== videoPid || !(p[3] & 16)) continue;
    let start = p[3] & 32 ? 5 + p[4] : 4;
    if (p[1] & 64) {
      if (!(p[3] & 32) || !p[4] || !(p[5] & 64) || start + 9 > p.length) return null;
      start += 9 + p[start + 8];
    }
    if (start < p.length) parts.push(p.subarray(start));
  }
  if (!parts.length) return null;
  const bytes = Buffer.concat(parts);
  // The shared scene encoder repeats Annex B parameter sets at every IDR.
  let sps = false, pps = false;
  for (let i = 2; i + 1 < bytes.length; i++) {
    if (bytes[i] !== 1 || bytes[i-1] || bytes[i-2]) continue;
    const type = bytes[i+1] & 31;
    if (type === 7) sps = true;
    if (type === 8) pps = true;
    if (type === 5 && sps && pps) return bytes;
  }
  return null;
}

// Pace complete pictures, including interleaved AAC, before the program clock,
// previews and optional broadcast delay. Never carry a queued old scene over a take.
class MpegTsPlayout {
  constructor({ videoPid = null, firstDue = null, socket, deliver, now, scheduleTimer, clearTimer, maxBytes, fail }) {
    this.tracker = videoPid === null ? new MpegTsVideoBoundaryTracker() : null;
    Object.assign(this, { videoPid, socket, deliver, now, scheduleTimer, clearTimer, maxBytes, fail });
    this.frames = [];
    this.parts = [];
    this.stamp = null;
    this.due = firstDue;
    this.earliest = -Infinity;
    this.timer = null;
    this.queuedBytes = 0;
    this.paused = false;
    this.closed = false;
  }

  // Track what the viewer has reached, including reordered pictures. A candidate
  // file can be decoded ahead of this boundary while the old file stays on air.
  reserveMediaCut(positionMs) {
    if (this.closed || this.reservation) throw new Error('视频正在交接，请稍后刷新');
    const ticket = { positionMs, aired:false };
    ticket.onAir = new Promise(resolve => { ticket.markAired = resolve; });
    ticket.release = () => {
      if (this.reservation !== ticket) return;
      this.reservation = null;
      this.clearTimer(ticket.timer);
      ticket.markAired(false);
      if (ticket.aired && !this.closed && !this.timer) this.pump();
    };
    ticket.timer = this.scheduleTimer(ticket.release, 2700);
    this.reservation = ticket;
    return ticket;
  }

  reserveCaptureFrame(timeoutMs) {
    if (this.closed || this.reservation) throw new Error('采集画面暂时不可用');
    const ticket = { aired:false };
    ticket.picture = new Promise((resolve, reject) => Object.assign(ticket, {resolve, reject}));
    ticket.onAir = new Promise(resolve => { ticket.markAired = resolve; });
    ticket.release = () => {
      if (this.reservation !== ticket) return;
      this.reservation = null;
      this.clearTimer(ticket.timer);
      ticket.reject(new Error('未收到完整的采集关键帧，本次修改已取消'));
      ticket.markAired(false);
      if (ticket.aired && !this.closed && !this.timer) this.pump();
    };
    ticket.timer = this.scheduleTimer(ticket.release, timeoutMs);
    this.reservation = ticket;
    for (const frame of this.frames) {
      this.offerPicture(frame);
      if (ticket.frame) break;
    }
    return ticket;
  }

  offerPicture(frame) {
    const ticket = this.reservation;
    if (!ticket || ticket.frame) return;
    const bytes = pictureFromTs(frame.data, this.videoPid);
    if (bytes) {
      ticket.frame = frame;
      ticket.resolve(bytes);
    }
  }

  push(buffer) {
    if (this.closed) return false;
    this.queuedBytes += buffer.length;
    if (this.queuedBytes > this.maxBytes) {
      this.close();
      this.fail(new Error('节目帧缓冲超出上限，请检查输入视频的时间戳'));
      return false;
    }
    let start = 0;
    for (let offset = 0; offset + TS_PACKET_SIZE <= buffer.length; offset += TS_PACKET_SIZE) {
      if (this.videoPid === null) {
        this.tracker.observePacket(buffer.subarray(offset, offset + TS_PACKET_SIZE));
        this.videoPid = this.tracker.videoPid;
      }
      if (!(buffer[offset + 1] & 0x40)
          || (((buffer[offset + 1] & 31) << 8) | buffer[offset + 2]) !== this.videoPid) continue;
      const fields = timestampFields(buffer.subarray(offset, offset + TS_PACKET_SIZE));
      const time = fields.find(f => f.kind === 'dts') || fields.find(f => f.kind === 'pts');
      if (!time) continue;
      const stamp = unwrapNear(time.value, this.stamp);
      if (this.stamp !== null) {
        if (offset > start) this.parts.push(buffer.subarray(start, offset));
        const delta = Number(stamp - this.stamp) / 90;
        const frame = { data: Buffer.concat(this.parts), ptsMs:this.pendingPtsMs, duration: delta > 0 && delta <= 500 ? delta : 0 };
        this.frames.push(frame);
        if (this.reservation?.picture) this.offerPicture(frame);
        this.parts = [];
        start = offset;
      }
      const pts = unwrapNear((fields.find(f => f.kind === 'pts') || time).value, stamp);
      this.firstPts ??= pts;
      this.pendingPtsMs = Number(pts - this.firstPts) / 90;
      this.stamp = stamp;
    }
    if (start < buffer.length) this.parts.push(buffer.subarray(start));
    if (!this.paused && (this.frames.length >= 120 || this.queuedBytes > this.maxBytes / 2) && this.frames.length) {
      this.socket.pause?.();
      this.paused = true;
    }
    if (!this.timer) this.pump();
    return true;
  }

  pump() {
    this.timer = null;
    if (this.closed || !this.frames.length || this.reservation?.aired) return;
    const now = Number(this.now());
    if (this.due === null) this.due = now + (this.tracker ? 140 : 0);
    if (now >= Math.max(this.due, this.earliest) - 0.5) {
      if (this.reservation?.positionMs != null && this.frames[0].ptsMs >= this.reservation.positionMs - 0.1) {
        this.reservation.aired = true;
        this.reservation.markAired(true);
        return;
      }
      const frame = this.frames.shift();
      this.presentedMs = Math.max(this.presentedMs ?? 0, frame.ptsMs);
      this.queuedBytes -= frame.data.length;
      // Correct small timer jitter without dumping a backlog after a scheduling stall.
      // Keep an absolute timebase even on hosts with a coarse timer resolution.
      // Preserve the clock through short scheduling stalls. Discarding the entire
      // delay each time would slowly consume the downstream player's buffer.
      if (now - this.due > 1000) this.due = now - 250;
      const scheduledAt = this.due;
      this.due += frame.duration;
      this.earliest = now + frame.duration * 0.6;
      this.deliver(frame.data, scheduledAt);
      if (this.reservation?.frame === frame) {
        this.reservation.aired = true;
        this.reservation.markAired(true);
        return;
      }
      if (this.closed) return;
      if (this.paused && (this.frames.length === 0 || (this.frames.length < 45 && this.queuedBytes < this.maxBytes / 4))) {
        this.paused = false;
        this.socket.resume?.();
      }
    }
    if (this.frames.length) {
      const next = Math.max(this.due, this.earliest);
      this.timer = this.scheduleTimer(() => this.pump(), Math.max(2, Math.round(next - Number(this.now()))));
      this.timer?.unref?.();
    }
  }

  close({ drain = false } = {}) {
    this.closed = true;
    this.reservation?.release();
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    if (drain) for (const frame of this.frames) this.deliver(frame.data);
    this.frames = [];
    this.parts = [];
    this.queuedBytes = 0;
  }
}

module.exports = { MpegTsPlayout };
