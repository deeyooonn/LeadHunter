BEGIN;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS website_audit jsonb;
CREATE TABLE public.discovery_city_cache (cache_key text PRIMARY KEY, geocode jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.discovery_service_leases (
  service text PRIMARY KEY CHECK(service IN ('nominatim','overpass')),
  owner uuid, held_until timestamptz NOT NULL DEFAULT '-infinity', next_allowed_at timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO public.discovery_service_leases(service) VALUES ('nominatim'),('overpass');
ALTER TABLE public.discovery_city_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_service_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.discovery_city_cache,public.discovery_service_leases FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.discovery_city_cache,public.discovery_service_leases TO service_role;
CREATE POLICY cache_server_only ON public.discovery_city_cache TO service_role USING(true) WITH CHECK(true);
CREATE POLICY lease_server_only ON public.discovery_service_leases TO service_role USING(true) WITH CHECK(true);
CREATE FUNCTION public.claim_discovery_service(p_service text,p_owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE claimed boolean;
BEGIN
  IF p_owner IS NULL THEN RETURN false; END IF;
  UPDATE public.discovery_service_leases SET owner=p_owner,held_until=clock_timestamp()+interval '90 seconds', next_allowed_at=clock_timestamp()+interval '1 second'
  WHERE service=p_service AND held_until <= clock_timestamp() AND next_allowed_at <= clock_timestamp() RETURNING true INTO claimed;
  RETURN coalesce(claimed,false);
END;
$$;
CREATE FUNCTION public.release_discovery_service(p_service text,p_owner uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE public.discovery_service_leases SET owner=NULL,held_until=clock_timestamp(),
    next_allowed_at=greatest(next_allowed_at,clock_timestamp()+interval '1 second')
  WHERE service=p_service AND owner=p_owner
$$;
REVOKE ALL ON FUNCTION public.claim_discovery_service(text,uuid),public.release_discovery_service(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_discovery_service(text,uuid),public.release_discovery_service(text,uuid) TO service_role;
COMMIT;
