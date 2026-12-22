-- Pasta do embarque (Doc 24): ela nasce vazia, e a finalidade é uma das coisas
-- que se escolhe depois. Quem saiu continua tendo finalidade, porque a trava
-- sanitária do abate (R18) depende dela.
ALTER TABLE core.shipment ALTER COLUMN purpose DROP NOT NULL;
ALTER TABLE core.shipment DROP CONSTRAINT IF EXISTS shipment_departed_purpose;
ALTER TABLE core.shipment
  ADD CONSTRAINT shipment_departed_purpose CHECK (dispatched_at IS NULL OR purpose IS NOT NULL);
