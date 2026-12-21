# Security policy

ECHA is intended for authorized local assistance, defensive review and development. Its security features support reviewing code and configuration within an explicitly selected workspace, protecting credentials and recording task actions. Use it only on systems and data you own or have permission to assess.

The application uses authenticated loopback APIs, scoped permissions, bounded native operations, explicit write approval and privacy-aware provider routing. Some capabilities depend on Windows, configured services and local deployment settings. Review the [privacy guide](docs/PRIVACY_AND_RETENTION.md) and [current verification records](docs/implementation/TEST_RESULTS.md) before deployment.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting when available. If it is unavailable, open an issue requesting a private contact channel without including exploit details, credentials or personal data. Include the affected revision and a minimal reproduction in the private report. Avoid testing against third-party systems without authorization.
