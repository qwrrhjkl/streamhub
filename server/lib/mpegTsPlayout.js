'use strict';

const { TS_PACKET_SIZE, timestampFields, unwrapNear } = require('./mpegTsTimeline');
const { MpegTsVideoBoundaryTracker } = require('./mpegTsSwitchGate');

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
        this.frames.push({ data: Buffer.concat(this.parts), duration: delta > 0 && delta <= 500 ? delta : 0 });
        this.parts = [];
        start = offset;
      }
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
    if (this.closed || !this.frames.length) return;
    const now = Number(this.now());
    if (this.due === null) this.due = now + (this.tracker ? 140 : 0);
    if (now >= Math.max(this.due, this.earliest) - 0.5) {
      const frame = this.frames.shift();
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
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    if (drain) for (const frame of this.frames) this.deliver(frame.data);
    this.frames = [];
    this.parts = [];
    this.queuedBytes = 0;
  }
}

module.exports = { MpegTsPlayout };
