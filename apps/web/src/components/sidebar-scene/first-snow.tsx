import { useSvgId } from "./svg-id";

/**
 * Plan 465: First Snow's scene (Astra's round-2 drawing): a moonlit sky over a snowy hillside, a lit cabin, a grove, and
 * a fir hung with garland, baubles and lights under a gold star. Every colour is its palette's own (`--scene-*`, in the
 * palette's generated block) or the sidebar's chosen fill (the cabin's walls). Each piece is a `data-part` the First
 * snowfall switch puts up one by one (lib/celebrate); at rest it's a still picture.
 */
export function FirstSnowScene() {
  const glow = useSvgId();
  return (
    <svg viewBox="0 0 244 204" preserveAspectRatio="xMidYMax meet" aria-hidden focusable="false" data-testid="scene-first-snow">
      <defs>
        <radialGradient id={glow}>
          <stop style={{ stopColor: "var(--scene-gold)", stopOpacity: ".4" }} />
          <stop offset="1" style={{ stopColor: "var(--scene-gold)", stopOpacity: "0" }} />
        </radialGradient>
      </defs>
      <g data-part="sky">
        <g opacity=".75">
          <circle cx="12" cy="60" r="1.5" fill="var(--scene-snow)" />
          <circle cx="22" cy="93" r="1" fill="var(--scene-snow)" />
          <circle cx="35" cy="18" r="1" fill="var(--scene-snow)" />
          <circle cx="45" cy="80" r="1.4" fill="var(--scene-snow)" />
          <circle cx="51" cy="104" r="1.1" fill="var(--scene-snow)" />
          <circle cx="72" cy="53" r="1.25" fill="var(--scene-snow)" />
          <circle cx="89" cy="87" r="1" fill="var(--scene-snow)" />
          <circle cx="95" cy="18" r="1.4" fill="var(--scene-snow)" />
          <circle cx="112" cy="73" r="1.2" fill="var(--scene-snow)" />
          <circle cx="118" cy="112" r="1" fill="var(--scene-snow)" />
          <circle cx="131" cy="34" r="1" fill="var(--scene-snow)" />
          <circle cx="142" cy="84" r="1.5" fill="var(--scene-snow)" />
          <circle cx="195" cy="15" r="1.3" fill="var(--scene-snow)" />
          <circle cx="211" cy="64" r="1.2" fill="var(--scene-snow)" />
          <circle cx="218" cy="96" r="1.25" fill="var(--scene-snow)" />
          <circle cx="235" cy="49" r="1" fill="var(--scene-snow)" />
          <circle cx="231" cy="120" r="1.3" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(16 35) scale(0.6)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-gold)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(99 54) scale(0.8)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-gold)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(80 99) scale(0.6)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-gold)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(225 30) scale(0.8)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-gold)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(124 90) scale(0.6)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-gold)" />
        </g>
      </g>
      <g data-part="moon">
        <circle cx="46" cy="50" r="30" fill={`url(#${glow})`} />
        <path d="M51 36A15 15 0 1 0 60 59A17 17 0 0 1 51 36" fill="var(--scene-gold)" />
      </g>
      <g data-part="hill">
        <path d="M0 122Q35 114 86 132T187 124Q225 112 244 119V173H0Z" fill="var(--scene-grove)" />
      </g>
      <g data-part="fir">
        <g transform="translate(2 131) scale(0.825)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(21 137) scale(1.075)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(33 139) scale(0.725)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(92 143) scale(0.825)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(102 141) scale(1.175)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(113 145) scale(0.65)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(123 141) scale(0.95)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(223 139) scale(1.075)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="fir">
        <g transform="translate(239 132) scale(1.35)">
          <path d="M0 -40L-8 -22L-4 -23L-11 -12L-6 -13L-15 0H15L6 -13L11 -12L4 -23L8 -22Z" fill="var(--scene-grove)" />
        </g>
      </g>
      <g data-part="hill">
        <path d="M0 133C80 122 124 177 244 124V172H0Z" fill="var(--scene-ice)" />
      </g>
      <g data-part="cabin">
        <g transform="translate(36 106)">
          <path d="M31 3C38 -6 19 -8 27 -19" fill="none" stroke="var(--scene-snow)" strokeWidth="1.3" opacity=".55" />
          <path d="M28 6H35V20H28Z" fill="var(--scene-shade)" />
          <path d="M2 20L16 5L31 20V34H2Z" fill="var(--sidebar-accent)" />
          <path d="M31 20H50V34H31Z" fill="var(--scene-shade)" />
          <path d="M16 5H37L52 21H30Z" fill="var(--scene-snow)" />
          <path d="M-1 21L16 5L31 21" fill="none" stroke="var(--scene-snow)" strokeWidth="3" />
          <path d="M8 22H14V29H8ZM21 22H27V29H21ZM38 22H44V29H38Z" fill="var(--scene-gold)" />
        </g>
      </g>
      <g data-part="hill">
        <path d="M0 144Q42 124 111 149T244 138V168Q217 185 147 176Q73 160 0 168Z" fill="var(--scene-snow)" />
        <path d="M0 155Q43 146 105 163T244 151V176Q170 190 107 174T0 167Z" fill="var(--scene-ice)" />
        <path d="M0 161Q49 152 112 167T244 159V179C142 199 69 157 0 173Z" fill="var(--scene-snow)" />
        <ellipse cx="171" cy="165" rx="52" ry="5" fill="var(--scene-shade)" opacity=".17" />
      </g>
      <g data-part="trunk">
        <path d="M163 132H177V164H163Z" fill="var(--scene-shade)" />
      </g>
      <g data-part="tier">
        <g transform="translate(170 81) scale(1.089 1.141)">
          <path d="M0 0 Q-25 36 -56 51 Q-52 58 -31 55 Q-33 59 -34 60 Q-19 65 0 59 Q20 65 34 60 L31 55 Q50 59 56 51 Q26 36 0 0" fill="var(--scene-shade)" />
          <path d="M0 -5 Q-29 32 -56 50 Q-41 52 -25 46 L-29 53 Q-11 53 0 48 Q15 55 27 53 L24 46 Q40 52 56 50 Q23 22 0 -5" fill="var(--scene-pine)" />
          <path d="M0 -5 Q-19 28 -55 49 Q-36 45 -21 33 Q-35 48 -32 48 Q-10 42 0 30 Q7 42 25 44 L18 34 Q33 46 56 50 Q32 31 0 -5" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="tier">
        <g transform="translate(170 56) scale(0.875 1.031)">
          <path d="M0 0 Q-25 36 -56 51 Q-52 58 -31 55 Q-33 59 -34 60 Q-19 65 0 59 Q20 65 34 60 L31 55 Q50 59 56 51 Q26 36 0 0" fill="var(--scene-shade)" />
          <path d="M0 -5 Q-29 32 -56 50 Q-41 52 -25 46 L-29 53 Q-11 53 0 48 Q15 55 27 53 L24 46 Q40 52 56 50 Q23 22 0 -5" fill="var(--scene-pine)" />
          <path d="M0 -5 Q-19 28 -55 49 Q-36 45 -21 33 Q-35 48 -32 48 Q-10 42 0 30 Q7 42 25 44 L18 34 Q33 46 56 50 Q32 31 0 -5" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="tier">
        <g transform="translate(170 38) scale(0.625 0.859)">
          <path d="M0 0 Q-25 36 -56 51 Q-52 58 -31 55 Q-33 59 -34 60 Q-19 65 0 59 Q20 65 34 60 L31 55 Q50 59 56 51 Q26 36 0 0" fill="var(--scene-shade)" />
          <path d="M0 -5 Q-29 32 -56 50 Q-41 52 -25 46 L-29 53 Q-11 53 0 48 Q15 55 27 53 L24 46 Q40 52 56 50 Q23 22 0 -5" fill="var(--scene-pine)" />
          <path d="M0 -5 Q-19 28 -55 49 Q-36 45 -21 33 Q-35 48 -32 48 Q-10 42 0 30 Q7 42 25 44 L18 34 Q33 46 56 50 Q32 31 0 -5" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="tier">
        <g transform="translate(170 26) scale(0.411 0.625)">
          <path d="M0 0 Q-25 36 -56 51 Q-52 58 -31 55 Q-33 59 -34 60 Q-19 65 0 59 Q20 65 34 60 L31 55 Q50 59 56 51 Q26 36 0 0" fill="var(--scene-shade)" />
          <path d="M0 -5 Q-29 32 -56 50 Q-41 52 -25 46 L-29 53 Q-11 53 0 48 Q15 55 27 53 L24 46 Q40 52 56 50 Q23 22 0 -5" fill="var(--scene-pine)" />
          <path d="M0 -5 Q-19 28 -55 49 Q-36 45 -21 33 Q-35 48 -32 48 Q-10 42 0 30 Q7 42 25 44 L18 34 Q33 46 56 50 Q32 31 0 -5" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="garland">
        <path d="M156 50Q168 65 188 55M146 77Q169 94 197 74M135 100Q164 122 207 99M121 130Q163 150 217 125" fill="none" stroke="var(--scene-gold)" strokeWidth="1.45" />
      </g>
      <g data-part="bauble">
        <circle cx="161" cy="55" r="4.25" fill="var(--scene-gold)" />
        <circle cx="161" cy="55" r="3.6" fill="var(--scene-berry)" />
        <circle cx="159.92" cy="53.812" r="0.972" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="180" cy="62" r="4.65" fill="var(--scene-gold)" />
        <circle cx="180" cy="62" r="4" fill="var(--scene-berry)" />
        <circle cx="178.8" cy="60.68" r="1.08" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="152" cy="81" r="5.15" fill="var(--scene-gold)" />
        <circle cx="152" cy="81" r="4.5" fill="var(--scene-berry)" />
        <circle cx="150.65" cy="79.515" r="1.215" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="178" cy="84" r="4.05" fill="var(--scene-gold)" />
        <circle cx="178" cy="84" r="3.4" fill="var(--scene-berry)" />
        <circle cx="176.98" cy="82.878" r="0.918" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="194" cy="79" r="5.25" fill="var(--scene-gold)" />
        <circle cx="194" cy="79" r="4.6" fill="var(--scene-berry)" />
        <circle cx="192.62" cy="77.482" r="1.242" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="141" cy="106" r="5.15" fill="var(--scene-gold)" />
        <circle cx="141" cy="106" r="4.5" fill="var(--scene-berry)" />
        <circle cx="139.65" cy="104.515" r="1.215" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="165" cy="115" r="5.65" fill="var(--scene-gold)" />
        <circle cx="165" cy="115" r="5" fill="var(--scene-berry)" />
        <circle cx="163.5" cy="113.35" r="1.35" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="190" cy="110" r="5.45" fill="var(--scene-gold)" />
        <circle cx="190" cy="110" r="4.8" fill="var(--scene-berry)" />
        <circle cx="188.56" cy="108.416" r="1.296" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="204" cy="104" r="4.25" fill="var(--scene-gold)" />
        <circle cx="204" cy="104" r="3.6" fill="var(--scene-berry)" />
        <circle cx="202.92" cy="102.812" r="0.972" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="131" cy="137" r="5.65" fill="var(--scene-gold)" />
        <circle cx="131" cy="137" r="5" fill="var(--scene-berry)" />
        <circle cx="129.5" cy="135.35" r="1.35" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="154" cy="143" r="4.35" fill="var(--scene-gold)" />
        <circle cx="154" cy="143" r="3.7" fill="var(--scene-berry)" />
        <circle cx="152.89" cy="141.779" r="0.999" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="183" cy="143" r="6.15" fill="var(--scene-gold)" />
        <circle cx="183" cy="143" r="5.5" fill="var(--scene-berry)" />
        <circle cx="181.35" cy="141.185" r="1.485" fill="var(--scene-glint)" />
      </g>
      <g data-part="bauble">
        <circle cx="207" cy="133" r="5.25" fill="var(--scene-gold)" />
        <circle cx="207" cy="133" r="4.6" fill="var(--scene-berry)" />
        <circle cx="205.62" cy="131.482" r="1.242" fill="var(--scene-glint)" />
      </g>
      <g data-part="light">
        <circle cx="170" cy="39" r="8" fill={`url(#${glow})`} />
        <circle cx="170" cy="39" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="171" cy="58" r="8" fill={`url(#${glow})`} />
        <circle cx="171" cy="58" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="163" cy="73" r="8" fill={`url(#${glow})`} />
        <circle cx="163" cy="73" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="187" cy="76" r="8" fill={`url(#${glow})`} />
        <circle cx="187" cy="76" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="148" cy="95" r="8" fill={`url(#${glow})`} />
        <circle cx="148" cy="95" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="178" cy="101" r="8" fill={`url(#${glow})`} />
        <circle cx="178" cy="101" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="197" cy="97" r="8" fill={`url(#${glow})`} />
        <circle cx="197" cy="97" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="138" cy="122" r="8" fill={`url(#${glow})`} />
        <circle cx="138" cy="122" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="160" cy="131" r="8" fill={`url(#${glow})`} />
        <circle cx="160" cy="131" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="175" cy="126" r="8" fill={`url(#${glow})`} />
        <circle cx="175" cy="126" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="196" cy="128" r="8" fill={`url(#${glow})`} />
        <circle cx="196" cy="128" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="light">
        <circle cx="216" cy="128" r="8" fill={`url(#${glow})`} />
        <circle cx="216" cy="128" r="2.2" fill="var(--scene-gold)" />
      </g>
      <g data-part="star">
        <circle cx="170" cy="22" r="21" fill={`url(#${glow})`} />
        <path d="M170 9L173.67 16.95L182.36 17.98L175.93 23.93L177.64 32.52L170 28.24L162.36 32.52L164.07 23.93L157.64 17.98L166.33 16.95Z" fill="var(--scene-gold)" />
        <path d="M170 16L171.69 19.67L175.71 20.15L172.74 22.89L173.53 26.85L170 24.88L166.47 26.85L167.26 22.89L164.29 20.15L168.31 19.67Z" fill="var(--scene-glint)" />
      </g>
      <g data-part="spark">
        <g transform="translate(132 55) scale(0.8)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(211 84) scale(0.6)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-snow)" />
        </g>
      </g>
    </svg>
  );
}
