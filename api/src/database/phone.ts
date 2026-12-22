import { Transform } from 'class-transformer';
import { Matches, ValidateIf } from 'class-validator';

/** Telefone com DDD, guardado só em algarismos; vazio limpa. */
export function Phone(): PropertyDecorator {
  return (target, key) => {
    Transform(({ value }) => typeof value === 'string'
      ? value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '') || null
      : value)(target, key);
    ValidateIf((_, value) => value !== undefined && value !== null)(target, key);
    Matches(/^[1-9]\d{9,10}$/, { message: 'telefone com DDD: 10 ou 11 números' })(target, key);
  };
}
