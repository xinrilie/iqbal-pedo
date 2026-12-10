export function accessTokenClaims(user, csrfToken) {
  return {
    payload: {
      role: user.role,
      company_id: user.company_id,
      outlet_id: user.outlet_id,
      token_version: Number(user.auth_token_version ?? 1),
      csrf_token: csrfToken
    },
    options: { sub: String(user.id) }
  };
}
