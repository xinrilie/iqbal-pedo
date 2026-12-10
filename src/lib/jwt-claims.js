export function accessTokenClaims(user, csrfToken) {
  return {
    payload: {
      role: user.role,
      token_version: Number(user.auth_token_version) ?? 1,
      csrf_token: csrfToken
    },
    options: { sub: String(user.id) }
  };
}
