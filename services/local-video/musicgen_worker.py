#!/usr/bin/env python3
"""Generate a local instrumental soundtrack with Meta AudioCraft MusicGen."""
import argparse
from pathlib import Path
from audiocraft.models import MusicGen
from audiocraft.data.audio import audio_write

parser=argparse.ArgumentParser()
parser.add_argument("--prompt",required=True)
parser.add_argument("--duration",type=int,required=True)
parser.add_argument("--output",required=True)
args=parser.parse_args()
model=MusicGen.get_pretrained("facebook/musicgen-small")
model.set_generation_params(duration=max(1,min(args.duration,300)))
wav=model.generate([args.prompt])
target=Path(args.output)
target.parent.mkdir(parents=True,exist_ok=True)
audio_write(str(target.with_suffix("")),wav[0].cpu(),model.sample_rate,strategy="loudness")
