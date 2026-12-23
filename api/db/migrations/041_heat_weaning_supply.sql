-- Cio, desmame e sal ou ração no cocho. Só acrescenta; a API antiga continua
-- funcionando com ela. Tudo aqui sai dos eventos (R42).

CREATE TABLE read_model.heat_observation (
  event_id    uuid PRIMARY KEY REFERENCES core.event(id),
  animal_id   uuid NOT NULL REFERENCES core.animal(id),
  -- O que se viu; nulo quando a pessoa não disse.
  sign        text CHECK (sign IN ('STANDING', 'MOUNTING', 'MUCUS', 'RESTLESS')),
  occurred_at timestamptz NOT NULL
);
CREATE INDEX heat_observation_animal_idx ON read_model.heat_observation (animal_id, occurred_at DESC);

-- O pasto novo e o peso do desmame são PADDOCK_CHANGE e WEIGHING: aqui só a data.
CREATE TABLE read_model.weaning (
  event_id    uuid PRIMARY KEY REFERENCES core.event(id),
  -- Desmama-se uma vez, mesmo com dois aparelhos sem internet anotando.
  animal_id   uuid NOT NULL CONSTRAINT weaning_animal_uk UNIQUE REFERENCES core.animal(id),
  occurred_at timestamptz NOT NULL
);

CREATE TABLE read_model.supply_placed (
  event_id    uuid PRIMARY KEY REFERENCES core.event(id),
  property_id uuid NOT NULL REFERENCES core.property(id),
  paddock_id  uuid NOT NULL REFERENCES core.paddock(id),
  product     text NOT NULL CHECK (product IN ('SALT', 'FEED', 'OTHER')),
  sacks       integer NOT NULL CHECK (sacks BETWEEN 1 AND 500),
  occurred_at timestamptz NOT NULL
);
CREATE INDEX supply_placed_farm_idx ON read_model.supply_placed (property_id, occurred_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON read_model.heat_observation, read_model.weaning, read_model.supply_placed TO traceagro_app;
