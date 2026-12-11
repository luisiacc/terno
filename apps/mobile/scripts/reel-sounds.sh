#!/bin/sh
# Plan 396: the What matters reel's sounds, made here by synthesis (nothing to license; the recipe is the source).
# WAV at 22.05 kHz (the highest partial is 4.7 kHz), not AAC: AAC's encoder delay would put ~45 ms of silence before a
# tick meant to land with its row.
# Run from apps/mobile: sh scripts/reel-sounds.sh (needs ffmpeg). Writes assets/sounds/.
set -eu
out=assets/sounds
mkdir -p "$out"
rate=22050
enc="-ac 1 -ar $rate -c:a pcm_s16le -map_metadata -1 -fflags +bitexact -flags:a +bitexact"

# seven ticks, one per lit row, rising on a pentatonic scale from C5: a warm, muted pluck like a marimba bar (the
# fundamental and a soft fourth partial that dies first; a 2.5 ms attack so it never clicks)
i=1
for f in 523.25 587.33 659.25 783.99 880.00 1046.50 1174.66; do
  ffmpeg -loglevel error -y -f lavfi -i "aevalsrc='min(1,t*400)*(0.50*sin(2*PI*$f*t)*exp(-t*30)+0.10*sin(8*PI*$f*t)*exp(-t*90))':s=$rate:d=0.14" $enc "$out/tick-$i.wav"
  i=$((i + 1))
done

# the swell as the seven gather: low, warm air (pink noise in 250–800 Hz), rising and falling away in 280 ms
ffmpeg -loglevel error -y -f lavfi -i "anoisesrc=d=0.3:c=pink:a=0.6:seed=396:s=$rate" \
  -af "highpass=f=250,lowpass=f=800,afade=t=in:d=0.12:curve=qsin,afade=t=out:st=0.12:d=0.16:curve=qsin,volume=2.4" $enc "$out/whoosh.wav"

# the chime as the rows land, one note per row, 110 ms apart (D4, A4, F#5): a soft attack, a fundamental and a quiet
# inharmonic partial, and a long gentle tail
note() { echo "gt(t,$2)*min(1,(t-$2)*120)*(0.32*sin(2*PI*$1*(t-$2))*exp(-(t-$2)*2.5)+0.06*sin(2*PI*$1*2.76*(t-$2))*exp(-(t-$2)*6))"; }
ffmpeg -loglevel error -y -f lavfi -i "aevalsrc='$(note 293.66 0)+$(note 440.00 0.11)+$(note 739.99 0.22)':s=$rate:d=1.4" \
  -af "afade=t=out:st=1.05:d=0.35" $enc "$out/chime.wav"
