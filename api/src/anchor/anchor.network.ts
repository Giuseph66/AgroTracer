/**
 * O que dá para afirmar sobre a rede. Vale para todas as consultas de prova:
 * "comprovado" só na rede real e endossado pelas organizações atuais.
 */
export type NetworkInfo = { mode: 'real' | 'simulated'; laboratory: boolean };

export function expectedOrgs(): string[] {
  return (process.env.FABRIC_ENDORSING_ORGS ?? '')
    .split(',')
    .map((org) => org.trim())
    .filter(Boolean);
}

export function networkInfo(): NetworkInfo {
  const mode = process.env.FABRIC_MODE === 'real' ? 'real' : 'simulated';
  const orgs = expectedOrgs();
  // Org1MSP, Org2MSP: participantes de exemplo da rede de teste (blockchain/README.md).
  return { mode, laboratory: mode === 'real' && orgs.length > 0 && orgs.every((org) => /^Org\d+MSP$/.test(org)) };
}

export function networkKind(endorsingOrgs: unknown): 'CURRENT_FABRIC' | 'OTHER_OR_SIMULATED' {
  const expected = expectedOrgs();
  const received = Array.isArray(endorsingOrgs) ? endorsingOrgs : [];
  return expected.length > 0 && expected.every((org) => received.includes(org))
    ? 'CURRENT_FABRIC'
    : 'OTHER_OR_SIMULATED';
}
