-- Google login CSRF: the state is bound to the browser that started the login via a cookie.
ALTER TABLE oauth_states ADD COLUMN binding_hash TEXT;
