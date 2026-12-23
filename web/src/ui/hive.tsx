/** Rede de hexágonos regulares nos cantos da entrada, o mesmo desenho da marca. Só enfeite. */

const R = 46;
const W = Math.sqrt(3) * R;

/** Colmeia em linha e coluna; linha ímpar anda meia casa para o lado. */
const cell = (column: number, row: number): [number, number] => [column * W + (row % 2 ? W / 2 : 0), row * R * 1.5];
const corners = ([x, y]: [number, number]): [number, number][] => Array.from({ length: 6 }, (_, side) => {
  const angle = ((side * 60 - 90) * Math.PI) / 180;
  return [x + R * Math.cos(angle), y + R * Math.sin(angle)];
});

/** Casas escolhidas à mão, para o miolo ficar livre para a marca e o brinco. */
const CELLS: [number, number][] = [
  [0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [0, 2], [3, 1],
  [16, 0], [17, 0], [15, 1], [16, 1], [17, 2], [17, 3],
  [0, 10], [0, 11], [1, 11], [0, 12], [1, 12], [2, 12], [3, 13],
  [17, 9], [16, 10], [17, 11], [15, 12], [16, 12], [17, 12],
];
const HEXES = CELLS.map(([column, row]) => corners(cell(column, row)));
const NODES = HEXES.flatMap((points, index) => [points[index % 6]!, points[(index + 3) % 6]!]);

export function Hive() {
  return (
    <svg className="login-hive" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false">
      {HEXES.map((points, index) => <polygon key={index} points={points.map((point) => point.join()).join(' ')} />)}
      {NODES.map(([x, y], index) => <circle key={index} cx={x} cy={y} r={index % 5 ? 3.5 : 5} data-gold={index % 5 === 0 || undefined} />)}
    </svg>
  );
}
