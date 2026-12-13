#!/bin/sh
# Plan 437: the sounds for going back, five, made here by synthesis (nothing to license; the recipe is the source). They
# fall or settle. The opening sounds, wooden keys, come from scripts/open-sounds.mjs (§14). WAV, not AAC: AAC's
# encoder delay would put ~45 ms of silence before a sound meant to land with its screen. 44.1 kHz, as the openings.
# Each is level-matched by its gain (measured once: -22 dB RMS, peaks under -3 dBFS).
# Run from apps/mobile: sh scripts/ui-sounds.sh (needs ffmpeg). Writes modules/terno-feedback/sounds/back-*.wav (the iOS module bundles them; Android imports them).
set -eu
out=modules/terno-feedback/sounds
mkdir -p "$out"
rate=44100
enc="-ac 1 -ar $rate -c:a pcm_s16le -map_metadata -1 -fflags +bitexact -flags:a +bitexact"
# a sound from one expression: name, expression, seconds, gain (dB), then any shaping filters
gen() { ffmpeg -loglevel error -y -f lavfi -i "aevalsrc='$2':s=$rate:d=$3" -af "${5:-anull},volume=$4dB" $enc "$out/$1.wav"; }
A="min(1,t*330)" # a 3 ms attack, so nothing clicks
# a pluck at time o: the fundamental and a soft fourth partial that dies first (the reel's marimba)
pluck() { echo "gt(t,$2)*min(1,(t-$2)*400)*(0.5*sin(2*PI*$1*(t-$2))*exp(-(t-$2)*26)+0.09*sin(8*PI*$1*(t-$2))*exp(-(t-$2)*80))"; }
# a felt piano note at time o: the fundamental with its second and third harmonics, damped
felt() { echo "gt(t,$2)*min(1,(t-$2)*250)*(0.45*sin(2*PI*$1*(t-$2))*exp(-(t-$2)*8)+0.12*sin(4*PI*$1*(t-$2))*exp(-(t-$2)*14)+0.05*sin(6*PI*$1*(t-$2))*exp(-(t-$2)*22))"; }

# ---- going back ----
# Bubble: a smaller bubble falling from 900 to 520 Hz
gen back-bubble "$A*exp(-t*24)*(0.6*sin(2*PI*(520*t+380*(1-exp(-30*t))/30))+0.05*sin(4*PI*(520*t+380*(1-exp(-30*t))/30)))" 0.22 -3.92 "lowpass=f=3500,afade=t=out:st=0.15:d=0.07"
# Marimba: the same two plucks falling, C6 then G5
gen back-marimba "$(pluck 1046.50 0)+$(pluck 783.99 0.055)" 0.32 -3.44 "afade=t=out:st=0.26:d=0.06"
# Wood: a soft, low woodblock tap, D#5 with a hollow partial and a little breath
ffmpeg -loglevel error -y -f lavfi -i "aevalsrc='min(1,t*500)*(0.55*sin(2*PI*622.25*t)*exp(-t*42)+0.16*sin(2*PI*622.25*2.71*t)*exp(-t*70))':s=$rate:d=0.18" -f lavfi -i "anoisesrc=d=0.18:c=pink:a=0.3:seed=7:s=$rate" \
  -filter_complex "[1]bandpass=f=1400:w=900,afade=t=out:d=0.025,volume=0.5[n];[0][n]amix=inputs=2:normalize=0,lowpass=f=3200,afade=t=out:st=0.13:d=0.05,volume=-1.71dB" $enc "$out/back-wood.wav"
# Felt: a low open fifth settling, G4 and C5
gen back-felt "$(felt 392.00 0)+$(felt 523.25 0.012)" 0.42 -6.76 "lowpass=f=2000,afade=t=out:st=0.32:d=0.10"
# Air: a breath falling away onto a soft low thump
ffmpeg -loglevel error -y -f lavfi -i "anoisesrc=d=0.3:c=pink:a=0.5:seed=434:s=$rate" -f lavfi -i "aevalsrc='gt(t,0.12)*min(1,(t-0.12)*300)*0.4*sin(2*PI*196*(t-0.12))*exp(-(t-0.12)*24)':s=$rate:d=0.3" \
  -filter_complex "[0]highpass=f=350,lowpass=f=1500,lowpass=f=1800,afade=t=in:d=0.04:curve=qsin,afade=t=out:st=0.04:d=0.16:curve=qsin,volume=1.6[n];[n][1]amix=inputs=2:normalize=0,volume=0.19dB" $enc "$out/back-air.wav"
