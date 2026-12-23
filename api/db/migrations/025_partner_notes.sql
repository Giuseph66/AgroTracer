-- Combinados com parceiros: anotação administrativa, fora do catálogo de eventos
-- (Doc 25). Nada vai para a blockchain e nada se apaga: corrigir é linha nova
-- que aponta a antiga; encerrar só preenche as três colunas de encerramento.
CREATE TABLE IF NOT EXISTS core.partner_note (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  partner_id      uuid NOT NULL REFERENCES core.partner(id),
  property_id     uuid REFERENCES core.property(id),
  kind            text NOT NULL
                  CHECK (kind IN ('CONVERSATION','LOAN','PARTNERSHIP','SETTLEMENT','OTHER')),
  happened_on     date NOT NULL,
  note            text NOT NULL,
  amount          numeric(14,2) CHECK (amount >= 0),
  due_on          date,
  correction_of   uuid UNIQUE REFERENCES core.partner_note(id),
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  closed_by       uuid,
  closed_at       timestamptz,
  closing_note    text
);
CREATE INDEX IF NOT EXISTS partner_note_partner_idx
  ON core.partner_note (organization_id, partner_id, happened_on DESC);

GRANT SELECT, INSERT ON core.partner_note TO traceagro_app;
GRANT UPDATE (closed_by, closed_at, closing_note) ON core.partner_note TO traceagro_app;
