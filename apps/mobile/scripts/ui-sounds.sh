#!/bin/sh
# Plan 437: the sounds for opening an email and going back, five of each, made here by synthesis (nothing to license; the
# recipe is the source). Opening rises or brightens; going back falls or settles, 2 dB quieter. WAV, not AAC: AAC's
# encoder delay would put ~45 ms of silence before a sound meant to land with its screen. 44.1 kHz for the glass's partials.
# Each is level-matched by its gain (measured once: -20 dB RMS opening, -22 going back, peaks under -3 dBFS).
# Run from apps/mobile: sh scripts/ui-sounds.sh (needs ffmpeg). Writes modules/terno-feedback/sounds/open-*.wav and back-*.wav (the iOS module bundles them; Android imports them).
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

# ---- opening ----
# Bubble: a water bubble rising from 520 to 980 Hz, with a quiet octave
gen open-bubble "$A*exp(-t*20)*(0.6*sin(2*PI*(980*t-460*(1-exp(-35*t))/35))+0.06*sin(4*PI*(980*t-460*(1-exp(-35*t))/35)))" 0.24 -2.41 "lowpass=f=4000,afade=t=out:st=0.17:d=0.07"
# Marimba: two plucks rising a fourth, G5 then C6
gen open-marimba "$(pluck 783.99 0)+$(pluck 1046.50 0.055)" 0.32 -1.42 "afade=t=out:st=0.26:d=0.06"
# Glass: one soft glass ping, E6 with two inharmonic partials
gen open-glass "$A*(0.42*sin(2*PI*1318.5*t)*exp(-t*7)+0.10*sin(2*PI*1318.5*2.32*t)*exp(-t*16)+0.04*sin(2*PI*1318.5*4.25*t)*exp(-t*30))" 0.55 -0.57 "afade=t=out:st=0.40:d=0.15"
# Felt: a soft major third, E5 and G#5, struck 15 ms apart
gen open-felt "$(felt 659.25 0)+$(felt 830.61 0.015)" 0.42 -4.71 "lowpass=f=2600,afade=t=out:st=0.32:d=0.10"
# Air: a breath rising into a quiet A5
ffmpeg -loglevel error -y -f lavfi -i "anoisesrc=d=0.34:c=pink:a=0.5:seed=433:s=$rate" -f lavfi -i "aevalsrc='gt(t,0.07)*min(1,(t-0.07)*200)*0.22*sin(2*PI*880*(t-0.07))*exp(-(t-0.07)*11)':s=$rate:d=0.34" \
  -filter_complex "[0]highpass=f=700,lowpass=f=2600,lowpass=f=3000,afade=t=in:d=0.11:curve=qsin,afade=t=out:st=0.11:d=0.17:curve=qsin,volume=1.6[n];[n][1]amix=inputs=2:normalize=0,volume=4.09dB" $enc "$out/open-air.wav"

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
