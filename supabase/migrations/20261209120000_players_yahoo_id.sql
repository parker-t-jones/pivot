ALTER TABLE public.players ADD COLUMN yahoo_id text;

CREATE UNIQUE INDEX players_yahoo_id_idx ON public.players (yahoo_id) WHERE yahoo_id IS NOT NULL;
