-- Ocorrência do celular também muda o "Precisa de você"; o sinal de vida, não.
CREATE OR REPLACE FUNCTION core.live_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live_shipment('posicao', t.shipment_id)
     FROM (SELECT DISTINCT shipment_id FROM added) t;
  PERFORM core.live('alertas', o.organization_id, ARRAY[s.origin_property_id], kind => 'SHIPMENTS')
     FROM (SELECT DISTINCT shipment_id FROM added WHERE kind <> 'ALIVE') t
     JOIN core.shipment s ON s.id = t.shipment_id
     JOIN core.property o ON o.id = s.origin_property_id;
  RETURN NULL;
END $$;
