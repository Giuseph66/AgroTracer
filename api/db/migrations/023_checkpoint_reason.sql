-- Motivo do aviso da viagem (vou dormir, abastecer, caminhão quebrou...).
-- Opcional: o celular antigo continua avisando sem ele. O fato é o evento; aqui
-- é só a projeção.
ALTER TABLE read_model.shipment_checkpoint ADD COLUMN IF NOT EXISTS reason text;
