import { hoverTimes, wakeTree } from "./hover";
import { useSvgId } from "./svg-id";

/**
 * Plan 465: Glass Bauble's scene (Astra's round-2 drawing): a snow globe on a red ribbon across the sidebar, a faceted fir
 * inside it hung with gems and gold lights, its star tipping out of the glass, on a red velvet base. Every colour is the
 * palette's own (`--scene-*`) or its star; each piece a `data-part`, still at rest but for the globe under the pointer
 * (hover.ts): its snow swirls, the lights swing and the star shines.
 */
export function GlassBaubleScene() {
  const velvet = useSvgId();
  const gold = useSvgId();
  const glass = useSvgId();
  const gem = useSvgId();
  return (
    <svg viewBox="0 0 244 204" preserveAspectRatio="xMidYMax meet" aria-hidden focusable="false" data-testid="scene-glass-bauble" style={hoverTimes()}>
      <defs>
        <linearGradient id={velvet}>
          <stop offset="0%" style={{ stopColor: "var(--scene-red-dark)" }} />
          <stop offset="24%" style={{ stopColor: "var(--scene-red-light)" }} />
          <stop offset="56%" style={{ stopColor: "var(--scene-lacquer)" }} />
          <stop offset="92%" style={{ stopColor: "var(--scene-red-dark)" }} />
          <stop offset="100%" style={{ stopColor: "var(--scene-red-dark)" }} />
        </linearGradient>
        <linearGradient id={gold}>
          <stop offset="0%" style={{ stopColor: "var(--scene-gold-dark)" }} />
          <stop offset="22%" style={{ stopColor: "var(--scene-gold-light)" }} />
          <stop offset="48%" style={{ stopColor: "var(--scene-gold)" }} />
          <stop offset="67%" style={{ stopColor: "var(--scene-gold-pale)" }} />
          <stop offset="100%" style={{ stopColor: "var(--scene-gold-deep)" }} />
        </linearGradient>
        <radialGradient id={glass} cx=".52" cy=".4" r=".63">
          <stop style={{ stopColor: "var(--scene-shine)" }} />
          <stop offset=".82" style={{ stopColor: "var(--scene-glass)" }} />
          <stop offset="1" style={{ stopColor: "var(--scene-edge)" }} />
        </radialGradient>
        <radialGradient id={gem} cx=".37" cy=".22" r=".72">
          <stop style={{ stopColor: "var(--scene-gem-light)" }} />
          <stop offset=".55" style={{ stopColor: "var(--scene-lacquer)" }} />
          <stop offset="1" style={{ stopColor: "var(--scene-gem-dark)" }} />
        </radialGradient>
      </defs>
      <g data-part="ribbon">
        <path d="M0 111H244V133H0Z" fill="var(--scene-lacquer)" />
        <path d="M0 114H244M0 130H244" fill="none" stroke="var(--scene-gold-light)" strokeWidth="0.95" />
      </g>
      {/* the globe answers a hover: shaken, as it were (its glass is the outline the pointer finds) */}
      <g data-scene-hover="tree" data-testid="scene-tree" onPointerEnter={(e) => wakeTree(e.currentTarget)}>
        <g data-part="globe">
          <circle cx="122" cy="89" r="71" fill={`url(#${glass})`} stroke="var(--scene-rim)" strokeWidth="1.25" />
          <circle cx="122" cy="89" r="68" fill="none" stroke="var(--scene-white)" strokeWidth="1" opacity=".47" />
        </g>
        <g data-part="snow">
          <circle cx="72" cy="67" r="1.5" fill="var(--scene-white)" data-flake />
          <circle cx="87" cy="75" r="2" fill="var(--scene-white)" data-flake />
          <circle cx="93" cy="53" r="1.3" fill="var(--scene-white)" data-flake />
          <circle cx="102" cy="41" r="1.6" fill="var(--scene-white)" data-flake />
          <circle cx="67" cy="111" r="1.8" fill="var(--scene-white)" data-flake />
          <circle cx="83" cy="108" r="1" fill="var(--scene-white)" data-flake />
          <circle cx="82" cy="92" r="1.3" fill="var(--scene-white)" data-flake />
          <circle cx="150" cy="60" r="1.5" fill="var(--scene-white)" data-flake />
          <circle cx="156" cy="49" r="2.2" fill="var(--scene-white)" data-flake />
          <circle cx="165" cy="72" r="2" fill="var(--scene-white)" data-flake />
          <circle cx="178" cy="79" r="1.5" fill="var(--scene-white)" data-flake />
          <circle cx="156" cy="93" r="1.8" fill="var(--scene-white)" data-flake />
          <circle cx="171" cy="102" r="1.6" fill="var(--scene-white)" data-flake />
          <circle cx="168" cy="119" r="2" fill="var(--scene-white)" data-flake />
          <circle cx="142" cy="40" r="1.3" fill="var(--scene-white)" data-flake />
        </g>
        <g data-part="hill">
          <path d="M65 129Q81 121 104 132T178 129Q162 158 122 159Q86 159 65 129Z" fill="var(--scene-drift)" />
        </g>
        <g data-part="trunk">
          <path d="M117 113H127V144H117Z" fill="var(--scene-edge)" />
        </g>
        <g data-part="tier">
          <g transform="translate(122 75) scale(1.022 0.981)">
            <path d="M0 0L-45 50L0 56L45 50Z" fill="var(--scene-edge)" />
            <path d="M0 0L-45 50L0 42L45 50Z" fill="var(--scene-fir)" />
            <path d="M0 0L0 42L45 50Z" fill="var(--scene-fold)" />
            <path d="M0 0L-45 50L-24 45Z" fill="var(--scene-facet)" opacity=".28" />
          </g>
        </g>
        <g data-part="tier">
          <g transform="translate(122 51) scale(0.8 0.925)">
            <path d="M0 0L-45 50L0 56L45 50Z" fill="var(--scene-edge)" />
            <path d="M0 0L-45 50L0 42L45 50Z" fill="var(--scene-fir)" />
            <path d="M0 0L0 42L45 50Z" fill="var(--scene-fold)" />
            <path d="M0 0L-45 50L-24 45Z" fill="var(--scene-facet)" opacity=".28" />
          </g>
        </g>
        <g data-part="tier">
          <g transform="translate(122 26) scale(0.578 0.887)">
            <path d="M0 0L-45 50L0 56L45 50Z" fill="var(--scene-edge)" />
            <path d="M0 0L-45 50L0 42L45 50Z" fill="var(--scene-fir)" />
            <path d="M0 0L0 42L45 50Z" fill="var(--scene-fold)" />
            <path d="M0 0L-45 50L-24 45Z" fill="var(--scene-facet)" opacity=".28" />
          </g>
        </g>
        <g data-part="garland">
          <path d="M105 62Q123 76 140 60M95 86Q120 101 148 81M87 111Q119 128 158 108" fill="none" stroke="var(--scene-gold-light)" strokeWidth="1.65" />
        </g>
        <g data-part="bauble">
          <circle cx="110" cy="66" r="5.45" fill="var(--scene-cap)" />
          <circle cx="110" cy="66" r="4.8" fill={`url(#${gem})`} />
          <circle cx="108.32" cy="63.984" r="0.96" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="132" cy="68" r="4.85" fill="var(--scene-cap)" />
          <circle cx="132" cy="68" r="4.2" fill={`url(#${gem})`} />
          <circle cx="130.53" cy="66.236" r="0.84" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="101" cy="90" r="6.05" fill="var(--scene-cap)" />
          <circle cx="101" cy="90" r="5.4" fill={`url(#${gem})`} />
          <circle cx="99.11" cy="87.732" r="1.08" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="125" cy="91" r="5.95" fill="var(--scene-cap)" />
          <circle cx="125" cy="91" r="5.3" fill={`url(#${gem})`} />
          <circle cx="123.145" cy="88.774" r="1.06" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="144" cy="87" r="5.25" fill="var(--scene-cap)" />
          <circle cx="144" cy="87" r="4.6" fill={`url(#${gem})`} />
          <circle cx="142.39" cy="85.068" r="0.92" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="93" cy="115" r="6.05" fill="var(--scene-cap)" />
          <circle cx="93" cy="115" r="5.4" fill={`url(#${gem})`} />
          <circle cx="91.11" cy="112.732" r="1.08" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="116" cy="121" r="6.25" fill="var(--scene-cap)" />
          <circle cx="116" cy="121" r="5.6" fill={`url(#${gem})`} />
          <circle cx="114.04" cy="118.648" r="1.12" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="139" cy="119" r="6.35" fill="var(--scene-cap)" />
          <circle cx="139" cy="119" r="5.7" fill={`url(#${gem})`} />
          <circle cx="137.005" cy="116.606" r="1.14" fill="var(--scene-white)" />
        </g>
        <g data-part="bauble">
          <circle cx="154" cy="112" r="4.85" fill="var(--scene-cap)" />
          <circle cx="154" cy="112" r="4.2" fill={`url(#${gem})`} />
          <circle cx="152.53" cy="110.236" r="0.84" fill="var(--scene-white)" />
        </g>
        {/* top down: the order they swing in */}
        <g data-part="light">
          <g data-bulb>
            <circle cx="120" cy="53" r="3.8" fill={`url(#${gold})`} />
          </g>
        </g>
        <g data-part="light">
          <g data-bulb>
            <circle cx="137" cy="78" r="2.5" fill={`url(#${gold})`} />
          </g>
        </g>
        <g data-part="light">
          <g data-bulb>
            <circle cx="114" cy="81" r="3.5" fill={`url(#${gold})`} />
          </g>
        </g>
        <g data-part="light">
          <g data-bulb>
            <circle cx="128" cy="107" r="4" fill={`url(#${gold})`} />
          </g>
        </g>
        <g data-part="light">
          <g data-bulb>
            <circle cx="105" cy="108" r="3.5" fill={`url(#${gold})`} />
          </g>
        </g>
        <g data-part="star">
          <path d="M122 6L126.8 16.4L138.17 17.75L129.76 25.52L131.99 36.75L122 31.16L112.01 36.75L114.24 25.52L105.83 17.75L117.2 16.4Z" fill="var(--scene-gold-dark)" />
          <path d="M122 6L126.51 15.79L137.22 17.06L129.3 24.37L131.4 34.94L122 29.68L112.6 34.94L114.7 24.37L106.78 17.06L117.49 15.79Z" fill={`url(#${gold})`} />
          <path d="M122 6L122 22L107 17L118 16Z" fill="var(--scene-gold-pale)" />
          <path d="M122 22L132 35L122 30L112 35Z" fill="var(--scene-gold-deep)" />
        </g>
        <g data-part="hill">
          <path d="M74 139Q96 134 119 136Q151 139 168 141Q121 177 74 139Z" fill="var(--scene-snow)" />
        </g>
      </g>
      <g data-part="glint">
        <g opacity=".85">
          <path d="M66 63Q74 43 96 35" fill="none" stroke="var(--scene-white)" strokeWidth="4.8" />
          <path d="M62 76L63 72" fill="none" stroke="var(--scene-white)" strokeWidth="3.5" />
          <path d="M184 84Q185 103 176 116" fill="none" stroke="var(--scene-white)" strokeWidth="2.5" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(166 60) scale(1)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-white)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(75 84) scale(1)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--scene-white)" />
        </g>
      </g>
      <g data-part="base">
        <ellipse cx="122" cy="179" rx="61" ry="7" fill="var(--scene-edge)" opacity=".17" />
        <path d="M79 147H165L177 174Q180 180 173 180H71Q64 180 67 174Z" fill={`url(#${velvet})`} />
        <rect x="73" y="146" width="98" height="5" rx="2.5" fill={`url(#${gold})`} />
        <rect x="64" y="174" width="116" height="6" rx="3" fill={`url(#${gold})`} />
        <path d="M122 154L124.26 158.89L129.61 159.53L125.65 163.19L126.7 168.47L122 165.84L117.3 168.47L118.35 163.19L114.39 159.53L119.74 158.89Z" fill={`url(#${gold})`} />
        <path d="M82 162H104M140 162H162" fill="none" stroke="var(--scene-gold-light)" strokeWidth="1.5" />
        <circle cx="110" cy="162" r="1.5" fill="var(--scene-gold-pale)" />
        <circle cx="134" cy="162" r="1.5" fill="var(--scene-gold-pale)" />
      </g>
      <g data-part="spark">
        <g transform="translate(46 47) scale(1)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--star)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(28 77) scale(0.6)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--star)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(202 73) scale(1)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--star)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(187 35) scale(0.6)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--star)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(40 153) scale(0.8)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--star)" />
        </g>
      </g>
      <g data-part="spark">
        <g transform="translate(203 151) scale(0.8)">
          <path d="M0 -6 Q.6 -.8 4.5 0 Q.6 .6 0 6 Q-.6 .6 -4.5 0 Q-.6 -.8 0 -6" fill="var(--star)" />
        </g>
      </g>
    </svg>
  );
}
