# Security reporting

TongaLang currently executes trusted `.tg` source files with the permissions of
the user who runs it. It is not a sandbox for untrusted programs. The browser
playground adds separate worker and resource limits and does not expose Python
package installation or filesystem access.

Report a vulnerability privately to Leo Mabuku through the contact route on
https://leomabuku.me/contact/. Do not open a public issue containing an exploit,
credentials or personal data. Include the affected version, platform, minimal
reproduction and observed impact.

There is no published security SLA yet. This is a personal maintained project;
response time depends on severity and Leo's availability.
