#!/usr/bin/env python3
"""
Generate Standard MIDI Files (SMF Type 1) for Nalu's built-in alert sounds.

Outputs:
  scripts/sounds/midi/nalu-gentle-bell.mid  (Enter Focus — "晨光启程", progressive Gmaj9 awakening, 7.6s)
  scripts/sounds/midi/nalu-warm-chime.mid   (Alarm — "暖色和弦", seamless 2-bar / 4.0s warm acoustic loop)
  scripts/sounds/midi/nalu-soft-rise.mid    (Enter Break — "晚风歇息", Oyasumi-inspired Fmaj9 swell & unwind, 10.8s)

Zero external dependencies — uses Python standard library only.
Rendered via macOS local Roland GS SoundBank (gs_instruments.dls).
"""

from __future__ import annotations

import json
import math
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Tuple

TPQN = 480  # Ticks per quarter note

# Roland GS / General MIDI Program Numbers (0-indexed, Bank 0 in gs_instruments.dls)
GM_PIANO_1 = 0          # Acoustic Grand Piano
GM_ELECTRIC_PIANO_1 = 4 # Rhodes
GM_ELECTRIC_PIANO_2 = 5 # Chorused / Bell DX EP
GM_CELESTA = 8
GM_GLOCKENSPIEL = 9
GM_MUSIC_BOX = 10
GM_VIBRAPHONE = 11
GM_MARIMBA = 12
GM_NYLON_GUITAR = 24    # Nylon-str.Gt
GM_STEEL_GUITAR = 25    # Steel-str.Gt
GM_ORCHESTRAL_HARP = 46
GM_SLOW_STRINGS = 49    # Slow Strings
GM_FLUTE = 73           # Pastoral Flute
GM_WARM_PAD = 89

NOTE_OFFSETS = {
    "C": 0, "C#": 1, "Db": 1,
    "D": 2, "D#": 3, "Eb": 3,
    "E": 4,
    "F": 5, "F#": 6, "Gb": 6,
    "G": 7, "G#": 8, "Ab": 8,
    "A": 9, "A#": 10, "Bb": 10,
    "B": 11,
}


def note(name: str) -> int:
    """Convert scientific pitch notation (e.g. 'C5', 'F#5', 'Bb4') to MIDI note number."""
    if len(name) >= 2 and name[1] in ("#", "b"):
        pitch, octave = name[:2], int(name[2:])
    else:
        pitch, octave = name[:1], int(name[1:])
    midi_num = (octave + 1) * 12 + NOTE_OFFSETS[pitch]
    assert 0 <= midi_num <= 127, f"Invalid MIDI note: {name} -> {midi_num}"
    return midi_num


def encode_vlq(value: int) -> bytes:
    """Encode a non-negative integer as a MIDI Variable-Length Quantity."""
    if value < 0:
        raise ValueError(f"VLQ cannot be negative: {value}")
    chunks = [value & 0x7F]
    value >>= 7
    while value:
        chunks.append((value & 0x7F) | 0x80)
        value >>= 7
    chunks.reverse()
    return bytes(chunks)


def beats_to_ticks(beats: float) -> int:
    return max(0, int(round(beats * TPQN)))


@dataclass
class MidiTrackBuilder:
    name: str
    channel: int = 0
    program: int | None = None
    volume: int = 100
    pan: int = 64
    reverb: int = 40
    chorus: int = 0
    # Tuples of (tick, sort_priority, raw_bytes)
    events: List[Tuple[int, int, bytes]] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.add_meta(0, 0x03, self.name.encode("utf-8"))
        if self.program is not None:
            # Bank Select MSB/LSB = 0, then Program Change
            self.add_cc(0.0, 0, 0, priority=1)
            self.add_cc(0.0, 32, 0, priority=1)
            self.events.append((0, 1, bytes([0xC0 | self.channel, self.program & 0x7F])))
            self.add_cc(0.0, 7, self.volume, priority=2)
            self.add_cc(0.0, 10, self.pan, priority=2)
            self.add_cc(0.0, 11, 127, priority=2)
            self.add_cc(0.0, 91, self.reverb, priority=2)
            if self.chorus > 0:
                self.add_cc(0.0, 93, self.chorus, priority=2)

    def add_meta(self, tick: int, meta_type: int, data: bytes) -> None:
        payload = bytes([0xFF, meta_type]) + encode_vlq(len(data)) + data
        self.events.append((tick, 0, payload))

    def add_tempo(self, beat: float, bpm: float) -> None:
        us_per_quarter = int(round(60_000_000 / bpm))
        data = us_per_quarter.to_bytes(3, "big")
        self.add_meta(beats_to_ticks(beat), 0x51, data)

    def add_time_signature(self, beat: float, numerator: int = 4, denominator: int = 4) -> None:
        denom_pow = {1: 0, 2: 1, 4: 2, 8: 3, 16: 4}[denominator]
        self.add_meta(beats_to_ticks(beat), 0x58, bytes([numerator, denom_pow, 24, 8]))

    def add_cc(self, beat: float, controller: int, value: int, priority: int = 2) -> None:
        tick = beats_to_ticks(beat)
        v = max(0, min(127, int(round(value))))
        self.events.append((tick, priority, bytes([0xB0 | self.channel, controller & 0x7F, v])))

    def add_sustain(self, start_beat: float, end_beat: float) -> None:
        self.add_cc(start_beat, 64, 127)
        self.add_cc(end_beat, 64, 0)

    def add_expression_curve(
        self,
        start_beat: float,
        end_beat: float,
        start_val: int,
        end_val: int,
        steps: int = 16,
        ease: str = "linear",
    ) -> None:
        for i in range(steps + 1):
            t = i / steps
            if ease == "cosine":
                shaped = 0.5 - 0.5 * math.cos(math.pi * t)
            elif ease == "quad_in":
                shaped = t * t
            elif ease == "quad_out":
                shaped = 1.0 - (1.0 - t) * (1.0 - t)
            else:
                shaped = t
            beat = start_beat + (end_beat - start_beat) * t
            val = start_val + (end_val - start_val) * shaped
            self.add_cc(beat, 11, int(round(val)))

    def add_note(self, pitch: str | int, start_beat: float, duration_beats: float, velocity: int) -> None:
        midi_num = note(pitch) if isinstance(pitch, str) else pitch
        vel = max(1, min(127, int(round(velocity))))
        start_tick = beats_to_ticks(start_beat)
        end_tick = beats_to_ticks(start_beat + duration_beats)
        if end_tick <= start_tick:
            end_tick = start_tick + 1
        self.events.append((start_tick, 4, bytes([0x90 | self.channel, midi_num, vel])))
        self.events.append((end_tick, 3, bytes([0x80 | self.channel, midi_num, 0])))

    def add_chord(
        self,
        pitches: List[str | int],
        start_beat: float,
        duration_beats: float,
        velocities: int | List[int],
        roll_beats: float = 0.0,
    ) -> None:
        for idx, p in enumerate(pitches):
            vel = velocities[idx] if isinstance(velocities, list) else velocities
            offset = idx * roll_beats
            self.add_note(p, start_beat + offset, max(0.05, duration_beats - offset), vel)

    def build_chunk(self) -> bytes:
        sorted_events = sorted(self.events, key=lambda e: (e[0], e[1]))
        body = bytearray()
        prev_tick = 0
        for tick, _, raw in sorted_events:
            delta = tick - prev_tick
            body.extend(encode_vlq(delta))
            body.extend(raw)
            prev_tick = tick
        # End of Track meta event
        body.extend(b"\x00\xFF\x2F\x00")
        return b"MTrk" + struct.pack(">I", len(body)) + bytes(body)


def write_midi_file(
    path: Path,
    tempo: float | List[Tuple[float, float]],
    tracks: List[MidiTrackBuilder],
) -> None:
    tempo_track = MidiTrackBuilder(name="Tempo & TimeSig")
    tempo_track.add_time_signature(0.0, 4, 4)
    if isinstance(tempo, list):
        for beat, bpm in tempo:
            tempo_track.add_tempo(beat, bpm)
    else:
        tempo_track.add_tempo(0.0, tempo)

    all_tracks = [tempo_track, *tracks]
    header = b"MThd" + struct.pack(">IHHH", 6, 1, len(all_tracks), TPQN)

    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        f.write(header)
        for trk in all_tracks:
            f.write(trk.build_chunk())


def build_gentle_bell(midi_dir: Path) -> dict:
    """
    nalu-gentle-bell — Enter Focus ("晨光启程")
    Key: G major (Cmaj9 -> D6/9 -> Em9 -> D/F# -> Gmaj9), 102 -> 106 -> 98 BPM
    Role: Progressive, non-startling JRPG-inspired awakening cue for entering work (~7.6s).
    """
    tempo_points = [
        (0.0, 102.0),
        (4.0, 106.0),
        (7.5, 103.0),
        (8.0, 98.0),
    ]

    # Nylon Guitar — warm fingerpicked foundation, progressively opening up
    nylon = MidiTrackBuilder(
        name="Nylon Guitar Arpeggio",
        channel=0,
        program=GM_NYLON_GUITAR,
        volume=106,
        pan=48,
        reverb=46,
        chorus=12,
    )
    nylon.add_expression_curve(0.0, 3.8, 76, 102, steps=16, ease="cosine")
    nylon.add_expression_curve(4.0, 8.0, 102, 118, steps=16, ease="cosine")
    nylon.add_expression_curve(8.0, 11.8, 118, 72, steps=16, ease="cosine")

    bar1_notes = [
        ("C3", 0.00, 1.95, 66),
        ("G3", 0.50, 1.45, 62),
        ("B3", 1.00, 1.00, 66),
        ("D4", 1.50, 0.90, 70),
        ("F#3", 2.00, 1.95, 68),
        ("A3", 2.50, 1.45, 64),
        ("D4", 3.00, 1.00, 70),
        ("E4", 3.50, 0.90, 74),
    ]
    for p, b, d, v in bar1_notes:
        nylon.add_note(p, b, d, v)

    bar2_notes = [
        ("E3", 4.00, 1.95, 68),
        ("B3", 4.50, 1.45, 64),
        ("F#4", 5.00, 1.05, 72),
        ("G4", 5.50, 0.95, 74),
        ("D3", 6.00, 1.95, 72),
        ("A3", 6.50, 1.45, 68),
        ("E4", 7.00, 1.05, 76),
        ("F#4", 7.50, 0.85, 80),
    ]
    for p, b, d, v in bar2_notes:
        nylon.add_note(p, b, d, v)

    nylon.add_chord(
        ["G3", "D4", "A4", "B4", "F#5"],
        8.00,
        3.60,
        [76, 74, 78, 82, 74],
        roll_beats=0.055,
    )

    # Steel Guitar — joins on Bar 2 on right side for airy acoustic stereo widening
    steel = MidiTrackBuilder(
        name="Steel Guitar Shimmer",
        channel=1,
        program=GM_STEEL_GUITAR,
        volume=86,
        pan=82,
        reverb=44,
        chorus=20,
    )
    steel.add_expression_curve(3.8, 8.0, 64, 108, steps=12, ease="cosine")
    steel.add_note("B4", 4.00, 1.10, 62)
    steel.add_note("D5", 4.75, 0.85, 66)
    steel.add_note("G5", 5.50, 0.90, 68)
    steel.add_note("A4", 6.00, 1.10, 68)
    steel.add_note("D5", 6.75, 0.85, 72)
    steel.add_note("F#5", 7.50, 0.75, 76)
    steel.add_chord(["G4", "B4", "D5", "G5"], 8.05, 3.40, [70, 74, 76, 72], roll_beats=0.04)

    # Slow Strings — emotional progressive swell from silence to radiant bloom
    strings = MidiTrackBuilder(
        name="Slow Strings Swell",
        channel=2,
        program=GM_SLOW_STRINGS,
        volume=92,
        pan=64,
        reverb=62,
        chorus=24,
    )
    strings.add_expression_curve(0.0, 2.0, 30, 54, steps=10, ease="quad_in")
    strings.add_expression_curve(2.0, 7.8, 54, 106, steps=20, ease="cosine")
    strings.add_expression_curve(7.8, 11.8, 106, 32, steps=20, ease="cosine")
    strings.add_chord(["C4", "G4"], 0.25, 1.85, [48, 46])
    strings.add_chord(["D4", "A4"], 2.00, 2.05, [58, 56])
    strings.add_chord(["E4", "B4", "G5"], 4.00, 2.05, [68, 70, 62])
    strings.add_chord(["D4", "A4", "F#5"], 6.00, 2.05, [76, 78, 70])
    strings.add_chord(["G3", "D4", "B4", "G5"], 8.00, 3.70, [74, 78, 82, 76])

    # Pastoral Flute — clear, hopeful ascending melody
    flute = MidiTrackBuilder(
        name="Pastoral Flute Lead",
        channel=3,
        program=GM_FLUTE,
        volume=96,
        pan=58,
        reverb=54,
        chorus=14,
    )
    flute.add_expression_curve(2.2, 8.0, 56, 112, steps=20, ease="cosine")
    flute.add_expression_curve(8.0, 11.4, 112, 48, steps=16, ease="cosine")
    flute.add_note("A4", 2.50, 0.75, 58)
    flute.add_note("B4", 3.25, 0.78, 66)
    flute.add_note("D5", 4.00, 1.40, 74)
    flute.add_note("E5", 5.50, 0.55, 76)
    flute.add_note("D5", 6.00, 0.95, 80)
    flute.add_note("F#5", 7.00, 0.98, 86)
    flute.add_note("G5", 8.00, 3.20, 92)

    # Piano 1 + Celesta — crisp crystalline arrival & upward focus sparkle
    piano = MidiTrackBuilder(
        name="Acoustic Piano Bloom",
        channel=4,
        program=GM_PIANO_1,
        volume=94,
        pan=42,
        reverb=46,
        chorus=10,
    )
    piano.add_sustain(4.0, 7.90)
    piano.add_sustain(8.0, 11.7)
    piano.add_chord(["E3", "B3", "G4"], 4.00, 1.90, [52, 56, 58], roll_beats=0.03)
    piano.add_chord(["D3", "A3", "F#4"], 6.00, 1.90, [58, 62, 66], roll_beats=0.03)
    piano.add_chord(["G3", "D4", "A4", "B4", "D5"], 8.00, 3.50, [74, 72, 76, 80, 78], roll_beats=0.035)

    celesta = MidiTrackBuilder(
        name="Celesta Sparkle",
        channel=5,
        program=GM_CELESTA,
        volume=92,
        pan=74,
        reverb=58,
        chorus=16,
    )
    celesta.add_sustain(7.0, 11.7)
    celesta.add_note("D5", 3.50, 0.80, 52)
    celesta.add_note("G5", 5.50, 0.85, 60)
    celesta.add_note("F#5", 7.00, 0.95, 70)
    celesta.add_note("A5", 7.50, 0.65, 74)
    celesta.add_note("G5", 8.00, 3.40, 84)
    celesta.add_note("B5", 8.22, 3.18, 78)
    celesta.add_note("D6", 8.44, 2.96, 72)

    # Harp — gentle upward sunrise glissando leading into tonic bloom
    harp = MidiTrackBuilder(
        name="Harp Sunrise Gliss",
        channel=6,
        program=GM_ORCHESTRAL_HARP,
        volume=88,
        pan=62,
        reverb=56,
        chorus=14,
    )
    harp.add_sustain(7.0, 11.7)
    for idx, p in enumerate(["G4", "B4", "D5"]):
        harp.add_note(p, 1.60 + idx * 0.14, 1.30, 44 + idx * 4)
    gliss = ["G4", "A4", "B4", "D5", "F#5", "G5", "A5", "B5"]
    for idx, p in enumerate(gliss):
        harp.add_note(p, 7.62 + idx * 0.095, 2.80, 56 + idx * 3)

    out_path = midi_dir / "nalu-gentle-bell.mid"
    write_midi_file(out_path, tempo_points, [nylon, steel, strings, flute, piano, celesta, harp])
    return {
        "id": "gentle-bell",
        "midi": "scripts/sounds/midi/nalu-gentle-bell.mid",
        "wav": "static/sounds/nalu-gentle-bell.wav",
        "duration": 7.6,
        "reverb": 27.0,
        "fadeOut": 0.65,
        "peakDb": -1.8,
    }


def build_warm_chime(midi_dir: Path) -> dict:
    """
    nalu-warm-chime — Default Alarm ("暖色和弦")
    Key: D major (Dmaj9 -> Gmaj7 -> Dmaj9), 120 BPM
    Role: Recognizable, warm, never harsh; loops seamlessly at exact 4.000s (2 bars of 4/4).
    """
    bpm = 120.0

    # Lead vibraphone: clear two-phrase acoustic alarm melody
    vibes = MidiTrackBuilder(
        name="Vibraphone Chime",
        channel=0,
        program=GM_VIBRAPHONE,
        volume=114,
        pan=52,
        reverb=42,
    )
    vibes.add_sustain(0.0, 2.15)
    vibes.add_sustain(2.22, 4.15)
    vibes.add_sustain(4.22, 7.90)
    vibes.add_note("F#5", 0.00, 0.75, 84)
    vibes.add_note("A5",  0.48, 0.75, 80)
    vibes.add_note("D6",  0.98, 1.15, 92)
    vibes.add_note("B5",  2.25, 0.65, 80)
    vibes.add_note("A5",  2.75, 0.65, 76)
    vibes.add_note("F#5", 3.25, 0.65, 78)
    vibes.add_note("E5",  3.75, 0.60, 72)
    vibes.add_note("F#5", 4.25, 3.30, 86)

    # Warm Rhodes electric piano chord bed
    ep = MidiTrackBuilder(
        name="Electric Piano Bed",
        channel=1,
        program=GM_ELECTRIC_PIANO_1,
        volume=100,
        pan=76,
        reverb=44,
    )
    ep.add_sustain(0.0, 2.15)
    ep.add_sustain(2.22, 4.15)
    ep.add_sustain(4.22, 7.90)
    ep.add_chord(["D4", "A4", "E5", "F#5"], 0.00, 2.05, [66, 68, 70, 72], roll_beats=0.03)
    ep.add_chord(["G4", "B4", "D5", "F#5"], 2.25, 1.85, [64, 66, 68, 70], roll_beats=0.03)
    ep.add_chord(["D4", "A4", "C#5", "E5", "F#5"], 4.25, 3.30, [64, 68, 64, 66, 70], roll_beats=0.03)

    # Marimba subtle rhythmic accent for unmistakable alarm presence
    marimba = MidiTrackBuilder(
        name="Marimba Pulse",
        channel=2,
        program=GM_MARIMBA,
        volume=92,
        pan=64,
        reverb=30,
    )
    marimba.add_note("D5", 0.00, 0.45, 76)
    marimba.add_note("A5", 0.98, 0.45, 70)
    marimba.add_note("G5", 2.25, 0.45, 72)
    marimba.add_note("D5", 4.25, 0.85, 76)

    # Subtle celesta bell gleam on the two peaks
    celesta = MidiTrackBuilder(
        name="Celesta Sparkle",
        channel=3,
        program=GM_CELESTA,
        volume=76,
        pan=68,
        reverb=50,
    )
    celesta.add_sustain(0.95, 7.90)
    celesta.add_note("D6", 1.00, 1.30, 62)
    celesta.add_note("A5", 4.28, 3.00, 58)
    celesta.add_note("D6", 4.33, 3.00, 52)

    out_path = midi_dir / "nalu-warm-chime.mid"
    write_midi_file(out_path, bpm, [vibes, ep, marimba, celesta])
    return {
        "id": "warm-chime",
        "midi": "scripts/sounds/midi/nalu-warm-chime.mid",
        "wav": "static/sounds/nalu-warm-chime.wav",
        "duration": 4.0,  # Exact 2 bars @ 120 BPM for seamless looping
        "reverb": 22.0,
        "fadeOut": 0.45,
        "peakDb": -1.5,
    }


def build_soft_rise(midi_dir: Path) -> dict:
    """
    nalu-soft-rise — Enter Break ("晚风歇息")
    Key: F major (Fmaj9 -> Cadd9/E -> Bbmaj7 -> Am7 -> Gm9 -> C9sus4 -> Fmaj9), 86 -> 68 BPM
    Role: Oyasumi-inspired whisper-soft fade-in, warm nostalgic bloom & ritardando unwind (~10.8s).
    """
    tempo_points = [
        (0.0, 86.0),
        (4.0, 86.0),
        (7.5, 82.0),
        (9.0, 76.0),
        (10.5, 68.0),
    ]

    # Nylon Guitar — opens solo and whisper-soft, gradually warming up then unwinding
    nylon = MidiTrackBuilder(
        name="Nylon Guitar Oyasumi",
        channel=0,
        program=GM_NYLON_GUITAR,
        volume=106,
        pan=48,
        reverb=48,
        chorus=14,
    )
    nylon.add_expression_curve(0.0, 4.0, 44, 102, steps=20, ease="cosine")
    nylon.add_expression_curve(4.0, 7.5, 102, 112, steps=14, ease="cosine")
    nylon.add_expression_curve(7.5, 13.2, 112, 46, steps=24, ease="cosine")

    guitar_pattern = [
        ("F3", 0.00, 1.95, 52),
        ("C4", 0.50, 1.45, 50),
        ("G4", 1.00, 1.05, 56),
        ("A4", 1.50, 0.90, 58),
        ("E3", 2.00, 1.95, 60),
        ("C4", 2.50, 1.45, 58),
        ("G4", 3.00, 1.05, 64),
        ("A4", 3.50, 0.90, 66),
        ("Bb2", 4.00, 1.95, 74),
        ("F3", 4.50, 1.45, 68),
        ("D4", 5.00, 1.05, 72),
        ("A4", 5.50, 0.95, 72),
        ("A2", 6.00, 1.05, 70),
        ("E3", 6.50, 0.75, 64),
        ("G2", 7.00, 1.50, 68),
        ("D3", 7.50, 1.00, 62),
        ("A3", 8.00, 0.90, 62),
        ("C3", 8.50, 1.65, 64),
        ("G3", 9.00, 1.20, 58),
        ("Bb3", 9.50, 0.95, 56),
        ("D4", 9.95, 0.80, 54),
    ]
    for p, b, d, v in guitar_pattern:
        nylon.add_note(p, b, d, v)

    nylon.add_chord(
        ["F3", "C4", "G4", "A4", "C5"],
        10.50,
        3.10,
        [62, 58, 56, 60, 52],
        roll_beats=0.08,
    )

    # Music Box — enters smoothly after the guitar establishes calm
    mbox = MidiTrackBuilder(
        name="Music Box Lullaby",
        channel=1,
        program=GM_MUSIC_BOX,
        volume=94,
        pan=78,
        reverb=58,
        chorus=22,
    )
    mbox.add_expression_curve(2.5, 5.5, 42, 98, steps=16, ease="cosine")
    mbox.add_expression_curve(5.5, 8.5, 98, 86, steps=12, ease="cosine")
    mbox.add_expression_curve(8.5, 13.2, 86, 40, steps=20, ease="cosine")

    melody = [
        ("E5", 2.75, 0.65, 54),
        ("G5", 3.35, 0.70, 62),
        ("A5", 4.00, 1.00, 76),
        ("G5", 5.00, 0.55, 70),
        ("F5", 5.50, 0.55, 68),
        ("E5", 6.00, 0.95, 70),
        ("D5", 7.00, 1.10, 66),
        ("C5", 8.00, 0.60, 60),
        ("D5", 8.50, 0.95, 62),
        ("E5", 9.50, 0.95, 60),
        ("F5", 10.50, 3.00, 62),
    ]
    for p, b, d, v in melody:
        mbox.add_note(p, b, d, v)

    # Celesta — delicate warm bell cushion joining gradually
    celesta = MidiTrackBuilder(
        name="Celesta Warm Bell",
        channel=2,
        program=GM_CELESTA,
        volume=86,
        pan=56,
        reverb=60,
        chorus=16,
    )
    celesta.add_expression_curve(1.2, 5.0, 36, 94, steps=16, ease="cosine")
    celesta.add_expression_curve(5.0, 13.2, 94, 42, steps=22, ease="cosine")
    celesta.add_sustain(1.5, 3.90)
    celesta.add_sustain(4.0, 8.40)
    celesta.add_sustain(8.5, 13.4)
    celesta.add_note("C5", 1.50, 1.60, 48)
    celesta.add_note("G5", 2.50, 1.40, 56)
    celesta.add_note("F5", 4.00, 1.80, 68)
    celesta.add_note("C5", 6.00, 1.05, 60)
    celesta.add_note("Bb4", 7.00, 1.30, 58)
    celesta.add_note("G4", 8.50, 1.50, 56)
    celesta.add_note("A5", 10.54, 2.80, 54)
    celesta.add_note("C6", 10.72, 2.65, 44)

    # Slow Strings — starts almost inaudible, swells smoothly into Bar 2-3, then exhales
    strings = MidiTrackBuilder(
        name="Slow Strings Embrace",
        channel=3,
        program=GM_SLOW_STRINGS,
        volume=92,
        pan=64,
        reverb=68,
        chorus=26,
    )
    strings.add_expression_curve(0.0, 2.0, 14, 38, steps=12, ease="quad_in")
    strings.add_expression_curve(2.0, 5.5, 38, 100, steps=18, ease="cosine")
    strings.add_expression_curve(5.5, 8.5, 100, 88, steps=12, ease="linear")
    strings.add_expression_curve(8.5, 13.4, 88, 20, steps=24, ease="cosine")

    strings.add_chord(["F3", "C4"], 0.25, 1.85, [44, 42])
    strings.add_chord(["E3", "G4", "C5"], 2.00, 2.05, [52, 56, 54])
    strings.add_chord(["Bb3", "F4", "D5"], 4.00, 2.05, [68, 72, 70])
    strings.add_chord(["A3", "E4", "C5"], 6.00, 1.05, [64, 68, 66])
    strings.add_chord(["G3", "D4", "A4"], 7.00, 1.55, [60, 64, 62])
    strings.add_chord(["C4", "F4", "G4"], 8.50, 2.05, [56, 58, 58])
    strings.add_chord(["F3", "C4", "A4", "E5"], 10.50, 3.00, [58, 62, 64, 50])

    # Harp — gentle mid-phrase sparkle + delicate descending evening cascade
    harp = MidiTrackBuilder(
        name="Harp Evening Cascade",
        channel=4,
        program=GM_ORCHESTRAL_HARP,
        volume=84,
        pan=68,
        reverb=60,
        chorus=16,
    )
    harp.add_expression_curve(3.5, 6.0, 60, 96, steps=10, ease="cosine")
    harp.add_expression_curve(8.5, 13.4, 96, 48, steps=18, ease="cosine")
    harp.add_sustain(3.5, 13.4)
    for idx, p in enumerate(["D4", "F4", "A4"]):
        harp.add_note(p, 3.65 + idx * 0.12, 1.60, 48 + idx * 3)
    cascade = ["A5", "G5", "F5", "E5", "C5", "A4", "G4", "F4"]
    for idx, p in enumerate(cascade):
        harp.add_note(p, 9.30 + idx * 0.15, 2.40, 58 - idx * 3)

    # E.Piano 2 (Roland GS Bell/Chorused EP) — subtle nostalgic halo
    ep2 = MidiTrackBuilder(
        name="Bell EP Nostalgic Halo",
        channel=5,
        program=GM_ELECTRIC_PIANO_2,
        volume=72,
        pan=52,
        reverb=62,
        chorus=32,
    )
    ep2.add_expression_curve(4.0, 13.4, 78, 42, steps=20, ease="cosine")
    ep2.add_sustain(4.0, 13.4)
    ep2.add_chord(["Bb3", "D4", "A4"], 4.00, 2.00, [48, 52, 50], roll_beats=0.04)
    ep2.add_chord(["F3", "C4", "G4", "A4", "E5"], 10.50, 3.00, [50, 54, 52, 56, 44], roll_beats=0.055)

    out_path = midi_dir / "nalu-soft-rise.mid"
    write_midi_file(out_path, tempo_points, [nylon, mbox, celesta, strings, harp, ep2])
    return {
        "id": "soft-rise",
        "midi": "scripts/sounds/midi/nalu-soft-rise.mid",
        "wav": "static/sounds/nalu-soft-rise.wav",
        "duration": 10.8,
        "reverb": 30.0,
        "fadeOut": 1.35,
        "peakDb": -2.6,
    }


def main() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    midi_dir = repo_root / "scripts" / "sounds" / "midi"
    midi_dir.mkdir(parents=True, exist_ok=True)

    manifest = [
        build_gentle_bell(midi_dir),
        build_warm_chime(midi_dir),
        build_soft_rise(midi_dir),
    ]

    manifest_path = midi_dir / "manifest.json"
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")

    for item in manifest:
        print(f"[generate-midi] wrote {item['midi']} ({item['duration']}s target)")


if __name__ == "__main__":
    main()
