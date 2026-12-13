# Fonts bundled in the phone app

## NewsreaderTitle.ttf (plan 441)

A newsletter's title in the reader (`lib/title-font.ts`). It's Production Type's [Newsreader](https://github.com/productiontype/Newsreader) 1.003, under the SIL Open Font License 1.1 (`OFL.txt`; the font has no Reserved Font Name). It's cut down to one static face and renamed "Newsreader Title" (PostScript `NewsreaderTitle`).

- Source: `ofl/newsreader/Newsreader[opsz,wght].ttf` in [google/fonts](https://github.com/google/fonts), SHA-256 `8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1`.
- Result: SHA-256 `e27d8a6833c2ce665748789ab00810270d878e451f2022323f0dbceb05ba745b`.

To cut it again, use [fontTools](https://github.com/fonttools/fonttools) 4.65.0 (`pip install fonttools==4.65.0`). The last step pins the font's modification time, so the result matches the SHA-256 above:

```sh
fonttools varLib.instancer 'Newsreader[opsz,wght].ttf' wght=500 opsz=25 -o inst.ttf
fonttools subset inst.ttf --unicodes='*' --layout-features+=tnum,lnum,onum,case,frac,sups,subs,ordn \
  --drop-tables+=DSIG,STAT --name-IDs='0,1,2,3,4,5,6,13,14' --output-file=sub.ttf
python3 - <<'EOF'
from fontTools.ttLib import TTFont
f = TTFont("sub.ttf", recalcTimestamp=False)
n = f["name"]
for i in (16, 17, 25):
    n.removeNames(nameID=i)
for i, v in ((1, "Newsreader Title"), (2, "Regular"), (3, "1.003;NewsreaderTitle;wght500-opsz25"), (4, "Newsreader Title"), (6, "NewsreaderTitle")):
    n.setName(v, i, 3, 1, 0x409)
    n.setName(v, i, 1, 0, 0)
f["OS/2"].usWeightClass = 500
f["OS/2"].fsSelection = (f["OS/2"].fsSelection & ~0b1100001) | 0b1000000
f["head"].macStyle = 0
f["head"].modified = 3879986893  # 2026-12-13 06:08:13 UTC, when it was first cut
f.save("NewsreaderTitle.ttf")
EOF
```

`plugins/fonts.js` (named in `app.json`) builds it into the app on both platforms through `expo-font`'s config plugin: the iOS target's resources and `UIAppFonts`, and Android's `assets/fonts/`. Nothing loads at run time. `src/lib/title-font.test.ts` checks the file's names, weight and coverage against `LETTERS` in `src/lib/title-font.ts`; update `LETTERS` if a new cut draws other letters. The licence text shown in the app (`src/lib/font-notices.ts`) must stay `OFL.txt` word for word.
