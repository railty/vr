/**
 * Real Yamaha C5 Grand Piano sampler (Salamander Grand Piano by Alexander Holm)
 * powered by the Web Audio API with zero external runtime dependencies.
 *
 * Uses 13 anchor MP3 recordings spaced every minor third (C3..C6) and applies
 * subtle playbackRate pitch-shifting (at most +-2 semitones) for all 37 keys.
 */

export interface SampleAnchor {
  readonly file: string;
  readonly midi: number;
  readonly label: string;
}

export const PIANO_SAMPLE_ANCHORS: readonly SampleAnchor[] = [
  { file: 'C3.mp3', midi: 48, label: 'C3' },
  { file: 'Ds3.mp3', midi: 51, label: 'D#3' },
  { file: 'Fs3.mp3', midi: 54, label: 'F#3' },
  { file: 'A3.mp3', midi: 57, label: 'A3' },
  { file: 'C4.mp3', midi: 60, label: 'C4' },
  { file: 'Ds4.mp3', midi: 63, label: 'D#4' },
  { file: 'Fs4.mp3', midi: 66, label: 'F#4' },
  { file: 'A4.mp3', midi: 69, label: 'A4' },
  { file: 'C5.mp3', midi: 72, label: 'C5' },
  { file: 'Ds5.mp3', midi: 75, label: 'D#5' },
  { file: 'Fs5.mp3', midi: 78, label: 'F#5' },
  { file: 'A5.mp3', midi: 81, label: 'A5' },
  { file: 'C6.mp3', midi: 84, label: 'C6' },
];

interface ActiveVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  midi: number;
  released: boolean;
}

export class PianoAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private buffers = new Map<number, AudioBuffer>();
  private activeVoices = new Map<number, ActiveVoice[]>();
  private rawCache = new Map<number, ArrayBuffer>();
  private loadingPromise: Promise<void> | null = null;

  public loadedCount = 0;
  public readonly totalCount = PIANO_SAMPLE_ANCHORS.length;
  public ready = false;
  public sustain = true;
  public onStatusChange: ((loaded: number, total: number, ready: boolean) => void) | null = null;

  private readonly baseUrl = `${import.meta.env.BASE_URL}audio/piano/`;

  /**
   * Begin fetching raw MP3 bytes immediately so they are ready before first tap.
   */
  public preload(): Promise<void> {
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      await Promise.all(
        PIANO_SAMPLE_ANCHORS.map(async (anchor) => {
          try {
            const res = await fetch(`${this.baseUrl}${anchor.file}`);
            if (!res.ok) {
              throw new Error(`HTTP ${res.status} for ${anchor.file}`);
            }
            const arrayBuf = await res.arrayBuffer();
            this.rawCache.set(anchor.midi, arrayBuf);

            if (this.ctx) {
              await this.decodeAnchor(anchor.midi, arrayBuf);
            } else {
              this.loadedCount++;
              this.onStatusChange?.(this.loadedCount, this.totalCount, this.ready);
            }
          } catch (err) {
            console.warn('[PianoAudioEngine] Failed to fetch sample:', anchor.file, err);
          }
        }),
      );

      if (this.ctx) {
        this.ready = this.buffers.size > 0;
      } else {
        this.ready = this.rawCache.size > 0;
      }
      this.onStatusChange?.(this.loadedCount, this.totalCount, this.ready);
    })();

    return this.loadingPromise;
  }

  /**
   * Ensure AudioContext is created and resumed (call on user gesture or XR start).
   */
  public async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.92;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore resume rejection if called outside a user gesture
      }
    }

    // Decode any fetched raw buffers that haven't been decoded yet
    const pending: Promise<void>[] = [];
    for (const [midi, arrayBuf] of this.rawCache.entries()) {
      if (!this.buffers.has(midi)) {
        pending.push(this.decodeAnchor(midi, arrayBuf));
      }
    }
    if (pending.length > 0) {
      await Promise.all(pending);
      this.ready = this.buffers.size > 0;
      this.onStatusChange?.(this.loadedCount, this.totalCount, this.ready);
    }
  }

  private async decodeAnchor(midi: number, arrayBuf: ArrayBuffer): Promise<void> {
    if (!this.ctx || this.buffers.has(midi)) return;
    try {
      const copy = arrayBuf.slice(0);
      const decoded = await this.ctx.decodeAudioData(copy);
      this.buffers.set(midi, decoded);
      this.loadedCount = Math.max(this.loadedCount, this.buffers.size);
      this.onStatusChange?.(this.buffers.size, this.totalCount, this.buffers.size === this.totalCount);
    } catch (err) {
      console.warn('[PianoAudioEngine] Failed to decode MIDI', midi, err);
    }
  }

  private findClosestAnchor(targetMidi: number): { anchorMidi: number; buffer: AudioBuffer } | null {
    let bestMidi = -1;
    let bestDist = Infinity;

    for (const midi of this.buffers.keys()) {
      const dist = Math.abs(targetMidi - midi);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = midi;
      }
    }

    if (bestMidi === -1) return null;
    const buffer = this.buffers.get(bestMidi);
    if (!buffer) return null;
    return { anchorMidi: bestMidi, buffer };
  }

  /**
   * Play a real Salamander Grand Piano note for the given MIDI number (e.g. 60 = C4).
   */
  public noteOn(midi: number, velocity = 0.85): void {
    // Lazily kick off unlock if not ready yet
    if (!this.ctx || this.ctx.state !== 'running' || this.buffers.size === 0) {
      void this.unlock().then(() => {
        if (this.ctx && this.ctx.state === 'running' && this.buffers.size > 0) {
          this.triggerNote(midi, velocity);
        }
      });
      return;
    }
    this.triggerNote(midi, velocity);
  }

  private triggerNote(midi: number, velocity: number): void {
    if (!this.ctx || !this.compressor) return;

    const closest = this.findClosestAnchor(midi);
    if (!closest) return;

    const now = this.ctx.currentTime;
    const clampedVel = Math.max(0.18, Math.min(1.0, velocity));
    const gainLevel = Math.pow(clampedVel, 1.35) * 0.88;

    const source = this.ctx.createBufferSource();
    source.buffer = closest.buffer;
    source.playbackRate.value = Math.pow(2, (midi - closest.anchorMidi) / 12);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + 0.005);

    source.connect(gain);
    gain.connect(this.compressor);

    const voice: ActiveVoice = { source, gain, midi, released: false };
    let list = this.activeVoices.get(midi);
    if (!list) {
      list = [];
      this.activeVoices.set(midi, list);
    }

    // Softly dampen excessive stacked voices on the exact same key
    if (list.length >= 3) {
      const oldest = list.shift();
      if (oldest) this.fadeOutVoice(oldest, 0.08);
    }
    list.push(voice);

    source.onended = () => {
      const voices = this.activeVoices.get(midi);
      if (voices) {
        const idx = voices.indexOf(voice);
        if (idx !== -1) voices.splice(idx, 1);
      }
      source.disconnect();
      gain.disconnect();
    };

    source.start(now);
  }

  /**
   * Release a note. When sustain is ON, the piano lets the real sample ring out naturally.
   */
  public noteOff(midi: number): void {
    if (this.sustain || !this.ctx) return;

    const list = this.activeVoices.get(midi);
    if (!list || list.length === 0) return;

    for (const voice of list) {
      if (!voice.released) {
        this.fadeOutVoice(voice, 0.32);
      }
    }
  }

  private fadeOutVoice(voice: ActiveVoice, durationSec: number): void {
    if (!this.ctx || voice.released) return;
    voice.released = true;

    const now = this.ctx.currentTime;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      voice.source.stop(now + durationSec + 0.03);
    } catch {
      // Source may already be stopped
    }
  }

  public setSustain(enabled: boolean): void {
    this.sustain = enabled;
    if (!enabled && this.ctx) {
      // Gently dampen any lingering notes when sustain is turned off
      for (const list of this.activeVoices.values()) {
        for (const voice of list) {
          this.fadeOutVoice(voice, 0.45);
        }
      }
    }
  }

  public dispose(): void {
    for (const list of this.activeVoices.values()) {
      for (const voice of list) {
        try {
          voice.source.stop();
        } catch {
          // ignore
        }
      }
    }
    this.activeVoices.clear();
    this.buffers.clear();
    this.rawCache.clear();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
