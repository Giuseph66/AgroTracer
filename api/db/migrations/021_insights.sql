-- Painel e Indicadores leem o ano inteiro de uma fazenda: sem índice por fazenda,
-- a pequena espera varrer os registros de todos os clientes.
CREATE INDEX IF NOT EXISTS event_property_idx ON core.event (property_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS animal_state_property_idx
  ON read_model.animal_state (current_property_id, lifecycle_status);
