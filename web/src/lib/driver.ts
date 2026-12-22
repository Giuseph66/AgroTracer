/** Quem só dirige vê e avisa apenas das próprias viagens (mesma conta de `onlyDrives` na API). */
export const onlyDrives = (roles: string[]) =>
  roles.includes('TRAN') && roles.every((role) => role === 'TRAN' || role === 'PUBL');
