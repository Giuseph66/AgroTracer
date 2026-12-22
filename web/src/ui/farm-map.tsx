/** A fazenda vista de cima: pastos, pivôs, curvas de nível, curral e gado. Só enfeite. */

type Point = [number, number];

const PADDOCKS: { shape: string; tone: number }[] = [
  { shape: '-20,-20 330,-20 300,190 -20,240', tone: 1 },
  { shape: '330,-20 610,-20 640,215 300,190', tone: 3 },
  { shape: '610,-20 900,-20 880,250 640,215', tone: 2 },
  { shape: '900,-20 1220,-20 1190,300 880,250', tone: 4 },
  { shape: '1220,-20 1460,-20 1460,345 1190,300', tone: 1 },
  { shape: '-20,240 300,190 345,455 -20,520', tone: 4 },
  { shape: '300,190 640,215 660,480 345,455', tone: 2 },
  { shape: '640,215 880,250 905,520 660,480', tone: 1 },
  { shape: '880,250 1190,300 1170,560 905,520', tone: 3 },
  { shape: '1190,300 1460,345 1460,610 1170,560', tone: 2 },
  { shape: '-20,600 320,545 350,920 -20,920', tone: 2 },
  { shape: '320,545 640,570 655,920 350,920', tone: 4 },
  { shape: '640,570 900,610 915,920 655,920', tone: 3 },
  { shape: '900,610 1165,655 1150,920 915,920', tone: 1 },
  { shape: '1165,655 1460,700 1460,920 1150,920', tone: 4 },
];

/** Curvas de nível do terraço: cada uma acompanha a de cima. */
const TERRACES = Array.from({ length: 11 }, (_, line) => {
  const y = -10 + line * 24;
  return `M300 ${y + 24}C400 ${y - 14} 470 ${y + 46} 560 ${y + 12}S660 ${y + 30} 700 ${y + 4}`;
});
const ROWS = Array.from({ length: 15 }, (_, line) => `M905 ${600 + line * 24}Q1030 ${572 + line * 24} 1170 ${642 + line * 22}`);

/** Gado indo do pasto para o cocho; sem sorteio, para o desenho ser sempre o mesmo. */
const HERD: Point[] = [
  [418, 300], [434, 316], [447, 297], [461, 325], [474, 306], [489, 331], [502, 312], [517, 341], [529, 322], [452, 344],
  [543, 350], [560, 366], [577, 372], [592, 389], [606, 398], [619, 416], [402, 322], [431, 339], [496, 352], [476, 356],
  [716, 640], [734, 652], [752, 644], [741, 668], [769, 662],
  [742, 330], [760, 345], [779, 338], [768, 362], [794, 356],
  [1010, 380], [1031, 392], [1049, 379], [1040, 409], [1068, 401],
];
const TREES: [number, number, number][] = [
  [22, 536, 17], [60, 551, 12], [668, 541, 17], [724, 533, 21], [781, 562, 14], [838, 553, 19],
  [962, 588, 15], [1018, 577, 20], [1076, 607, 14], [1132, 598, 19], [1222, 628, 16], [1287, 621, 21], [1346, 652, 14], [1408, 643, 18],
  [214, 86, 11], [246, 104, 8], [205, 118, 9], [812, 92, 11], [838, 118, 8], [1110, 124, 12], [1132, 148, 8], [560, 760, 11], [588, 780, 8],
];

export function FarmMap() {
  return (
    <svg className="farm-map" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false">
      <defs>
        <clipPath id="farm-terraces"><polygon points={PADDOCKS[1]!.shape} /></clipPath>
        <clipPath id="farm-rows"><polygon points={PADDOCKS[13]!.shape} /></clipPath>
      </defs>
      {PADDOCKS.map(({ shape, tone }) => <polygon key={shape} points={shape} className={`farm-${tone}`} />)}
      <g className="farm-furrow" clipPath="url(#farm-terraces)">{TERRACES.map((line) => <path key={line} d={line} />)}</g>
      <g className="farm-furrow" clipPath="url(#farm-rows)">{ROWS.map((line) => <path key={line} d={line} />)}</g>
      {/* Pivô central: o círculo do cerrado visto do avião. */}
      <g className="farm-pivot">
        <circle cx="178" cy="742" r="128" />
        <path d="M178 742L178 614A128 128 0 0 1 299 784Z" />
        <circle cx="1046" cy="136" r="98" />
        <path d="M1046 136L952 109A98 98 0 0 1 1100 54Z" />
      </g>
      <path className="farm-river" d="M-20 560C140 560 210 500 330 510S560 545 660 530 830 590 930 575 1130 620 1240 610 1380 660 1460 645" />
      <g className="farm-tree">{TREES.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}</g>
      <path className="farm-road" d="M655 920C650 800 640 700 642 590L655 470 636 215 612 -20" />
      {/* Curral: mangueiro, brete e cocho. */}
      <g className="farm-pen">
        <path d="M668 402h92v70h-92zM698 402v70M668 436h30M760 424h34v26h-34" />
        <circle cx="729" cy="437" r="19" />
      </g>
      <g className="farm-cattle">{HERD.map(([x, y]) => <ellipse key={`${x}-${y}`} cx={x} cy={y} rx="4" ry="2.3" transform={`rotate(${(x * 7 + y * 3) % 70} ${x} ${y})`} />)}</g>
    </svg>
  );
}
