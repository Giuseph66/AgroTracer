/**
 * Dia do abate de um evento `e` com o conteúdo `pl`: o que foi informado, ou o
 * do registro no fuso da pessoa. A tela Abate e o histórico do parceiro contam
 * pela mesma conta.
 */
export const slaughterDay = (event: string, payload: string, zone: string) =>
  `CASE WHEN ${payload}.canonical_json->>'slaughterDate' ~ '^\\d{4}-\\d{2}-\\d{2}$'
        THEN ${payload}.canonical_json->>'slaughterDate'
        ELSE to_char(${event}.occurred_at AT TIME ZONE ${zone}, 'YYYY-MM-DD') END`;
