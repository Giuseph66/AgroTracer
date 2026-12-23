/**
 * Idade máxima das regras do calendário, em SQL. Três consultas usam: a tela do
 * calendário, a agenda dos indicadores e o aviso de vacina atrasada.
 */

/** O produto `code` é vacina contra brucelose. */
export const isBrucellosis = (code: string) =>
  `EXISTS (SELECT 1 FROM core.vet_product bv WHERE bv.code = ${code} AND bv.target = 'BRUCELLOSIS')`;

/**
 * Dia em que se completam `months` meses, na mesma conta do aplicativo e do site
 * (`completedMonths`): sem o dia do nascimento no mês (30/06 + 8 cairia em
 * fevereiro), só completa no dia 1º do mês seguinte.
 */
export const completesOn = (birth: string, months: string) =>
  `((${birth} + make_interval(months => ${months}))::date
    + (extract(day FROM ${birth} + make_interval(months => ${months})) < extract(day FROM ${birth}))::int)`;

/**
 * Primeiro dia fora da regra. A idade máxima vale por meses inteiros ("até 8"
 * vai até a véspera de completar 9), menos na brucelose: ali sai ao completar,
 * como na lista do celular (3 meses até completar 8). Nulo sem limite ou sem
 * nascimento.
 */
export const closesOn = (birth: string, months: string, code: string) =>
  `CASE WHEN ${isBrucellosis(code)} THEN ${completesOn(birth, months)}
        ELSE (${birth} + make_interval(months => ${months} + 1))::date END`;
