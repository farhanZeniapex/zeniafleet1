# Claude artifact review

Reviewed manually on 12 Nov 2026:

- Product Guide: https://claude.ai/artifact/B89nYozLCdvAQYioW1piu4
- Launch QA: https://claude.ai/artifact/QPsxLbHic6VnRpo82E9uVg

## Product understanding

ZeniaFleets is a multi-tenant fleet and mobility ERP with one API and shared
masters for drivers, vehicles, vendors, customers, documents, invoices and
notifications. The product guide describes eight workspaces: Fleet Ops,
Corporate, Government Contracts, Employee Transport, Vehicle Rental,
Enterprise Core, Finance and Apps. It covers roughly 94 modules, 115 screens,
827 endpoints and 158 notification events.

Main business flows include retail website quotes/bookings, corporate duty
trips and duty slips, government contract billing cycles and TDS, employee
transport rosters/OTP/escort rules, self-drive rental KYC/handover/returns,
shared masters and compliance, finance/GST, and driver/rider/employee apps.

## QA understanding

The launch audit is for release candidate 1.0.0-rc1 (10 Nov 2026). It says the
core fare, government money, finance ledger, tenant isolation and notification
engines were verified locally, but the initial audit identified 12 P0 blockers
and 18 P1 issues. The artifact also states that the fixes were re-tested locally
but were not yet deployed.

Highest-risk areas listed by the audit:

- duplicate or uncapped payouts and payment paths;
- unguarded corporate, retail, ETMS and rental state transitions;
- booking/assignment/billing price inconsistencies;
- public duty-slip bill manipulation and phone/OTP exposure;
- tenant isolation gaps in coupons and some ETMS/rental data;
- rental settlement failure and employee-transport rebilling/OTP bypass;
- missing request error handling, audit rows, SMS DLT configuration and demo
  tenant setup.

The audit recommends first fixing money/security guards, then state machines,
public duty-slip hardening, billing consistency, notification go-live support,
demo-host setup and government migration cleanup. It explicitly says production
should remain read-only during QA and that no code was changed during the audit.

## Local run relevance

The artifacts describe the same local topology now running here:

- MySQL on port 3307
- API on port 5055
- Admin console on port 3016

This file is a local review note only; no application source files were changed.
