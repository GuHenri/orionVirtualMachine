import pg from "pg";

/**
 * Concede (ou reativa) o papel de revisor de verificações da OAB a uma identidade EXISTENTE. Operação de plataforma, só com a
 * credencial owner (CLI); não há endpoint para isso. A identidade nasce no primeiro login global ou na recuperação de senha.
 */
export async function grantReviewer(ownerUrl: string, email: string, grantedBy = "cli"): Promise<boolean> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const r = await client.query(
      `INSERT INTO platform_reviewers (identity_id, granted_by) SELECT id, $2 FROM identities WHERE email_normalized = lower($1)
       ON CONFLICT (identity_id) DO UPDATE SET active = true, granted_by = EXCLUDED.granted_by, granted_at = now()`,
      [email, grantedBy],
    );
    return (r.rowCount ?? 0) === 1;
  } finally {
    await client.end();
  }
}

export async function revokeReviewer(ownerUrl: string, email: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const r = await client.query(`UPDATE platform_reviewers SET active = false WHERE identity_id = (SELECT id FROM identities WHERE email_normalized = lower($1))`, [email]);
    return (r.rowCount ?? 0) === 1;
  } finally {
    await client.end();
  }
}
