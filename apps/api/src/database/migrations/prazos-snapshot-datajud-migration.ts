/**
 * Consulta automática por OAB (D-033) passa a GUARDAR o resultado do DataJud que ela já consulta para conferir o sigilo
 * (D-041): sigilo, qualidade e o snapshot dos processos em `tracked_processes`, como a Coleta Processual faz. Sem nova
 * consulta externa e sem tabela nova. Migration ADITIVA: só cria uma função.
 *
 * Segurança:
 *  - `juridico_app` continua SEM INSERT/UPDATE direto em `tracked_processes`; grava só por esta função SECURITY DEFINER.
 *  - O tenant vem de `app.tenant_id` (definido por `withTenantTx` a partir da sessão), nunca de parâmetro.
 *  - O candidato chega já redigido para RF09 (`redactForSigilo`: processo sigiloso guarda só identificação e datas).
 *  - Mesmas guardas da coleta: resultado conclusivo nunca é trocado por parcial nem por "não encontrado".
 */
export const PRAZOS_SNAPSHOT_DATAJUD_MIGRATION_SQL = `
CREATE OR REPLACE FUNCTION app_private.remember_datajud_result(
  p_process_number TEXT, p_decision TEXT, p_candidate JSONB, p_not_found BOOLEAN, p_last_publication DATE
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant UUID := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  v_prev TEXT;
  v_effective TEXT := p_decision;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'tenant_ausente' USING ERRCODE = 'P0001';
  END IF;
  IF p_process_number !~ '^[0-9]{1,25}$' THEN
    RAISE EXCEPTION 'numero_invalido' USING ERRCODE = 'P0001';
  END IF;
  IF p_decision NOT IN ('REPLACE', 'TOUCH', 'KEEP') THEN
    RAISE EXCEPTION 'decisao_invalida' USING ERRCODE = 'P0001';
  END IF;
  IF p_candidate IS NOT NULL AND (p_candidate->>'quality') NOT IN ('CONCLUSIVE', 'PARTIAL') THEN
    RAISE EXCEPTION 'candidato_invalido' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO tracked_processes (tenant_id, process_number, last_publication_at)
  VALUES (v_tenant, p_process_number, p_last_publication)
  ON CONFLICT (tenant_id, process_number) DO UPDATE
    SET last_publication_at = GREATEST(tracked_processes.last_publication_at, EXCLUDED.last_publication_at),
        last_seen_at = now();
  SELECT datajud_quality INTO v_prev FROM tracked_processes
   WHERE tenant_id = v_tenant AND process_number = p_process_number FOR UPDATE;

  IF v_effective = 'REPLACE' THEN
    IF p_candidate IS NULL AND NOT p_not_found THEN
      v_effective := 'KEEP';
    ELSIF v_prev = 'CONCLUSIVE' AND p_candidate IS NOT NULL AND p_candidate->>'quality' <> 'CONCLUSIVE' THEN
      v_effective := 'KEEP';
    ELSIF v_prev IN ('CONCLUSIVE', 'PARTIAL') AND p_not_found THEN
      v_effective := 'KEEP';
    END IF;
  END IF;

  IF v_effective = 'REPLACE' AND p_candidate IS NOT NULL THEN
    UPDATE tracked_processes
       SET datajud_quality = p_candidate->>'quality',
           snapshot = p_candidate->'processos',
           movement_count = COALESCE((p_candidate->>'movementCount')::int, 0),
           source_updated_at = p_candidate->>'sourceUpdatedAt',
           source_timestamp = p_candidate->>'sourceTimestamp',
           sigilo_level = (p_candidate->>'sigiloLevel')::int,
           collected_at = now()
     WHERE tenant_id = v_tenant AND process_number = p_process_number;
  ELSIF v_effective = 'REPLACE' THEN
    UPDATE tracked_processes
       SET datajud_quality = 'NOT_FOUND', snapshot = NULL, movement_count = 0, source_updated_at = NULL,
           source_timestamp = NULL, sigilo_level = NULL, collected_at = now()
     WHERE tenant_id = v_tenant AND process_number = p_process_number;
  ELSIF v_effective = 'TOUCH' THEN
    UPDATE tracked_processes SET collected_at = now() WHERE tenant_id = v_tenant AND process_number = p_process_number;
  END IF;
  UPDATE tracked_processes SET last_attempt_at = now(), updated_at = now()
   WHERE tenant_id = v_tenant AND process_number = p_process_number;
END;
$$;

REVOKE ALL ON FUNCTION app_private.remember_datajud_result(TEXT, TEXT, JSONB, BOOLEAN, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.remember_datajud_result(TEXT, TEXT, JSONB, BOOLEAN, DATE) TO juridico_app;
`;
