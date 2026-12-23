-- Rascunho de nota fiscal: anotação que se edita e se descarta, para montar a
-- prévia do DANFE. O sistema não emite: não é documento, não é fato de domínio
-- e nunca conta como a nota do embarque (por isso fica fora de core.document).
CREATE TABLE IF NOT EXISTS core.invoice_draft (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES core.organization(id),
  property_id      uuid NOT NULL REFERENCES core.property(id),
  shipment_id      uuid REFERENCES core.shipment(id),
  data             jsonb NOT NULL,
  created_by       uuid NOT NULL REFERENCES core.app_user(id),
  updated_by       uuid NOT NULL REFERENCES core.app_user(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- descartado some da lista; a linha fica, como as pastas descartadas
  discarded_at     timestamptz
);
CREATE INDEX IF NOT EXISTS invoice_draft_org_idx
  ON core.invoice_draft (organization_id, updated_at DESC) WHERE discarded_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON core.invoice_draft TO traceagro_app;
