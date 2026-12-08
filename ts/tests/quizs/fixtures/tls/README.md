# Public local TLS fixtures

These private keys are deliberately public, self-signed test data. They have no authority outside the local test server. Production adapters never load them. The CA override is restricted to numeric loopback endpoints; normal HTTPS always verifies its system trust chain and hostname.

Generated with OpenSSL `req -x509 -newkey rsa:2048 -nodes -days 3650`, with SAN `IP:127.0.0.1,DNS:localhost` for the successful fixture and `DNS:wrong.example.invalid` for hostname rejection.
