# Maintaining a legacy 1.x release

Read the [1.8.0 maintenance guide](https://github.com/cuttlely/cuttlely/blob/v1.8.0/docs/reference/hermes-upgrades.md) from the exact release checkout before servicing a 1.x installation. Keep that version's image available for rollback.

For Cuttlely 2.0.0 and later, use the [native runtime upgrade and compatibility guide](./kraken-native-runtime.md). Those releases use CHROMATA. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime, maintained in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository.

## Code scanning

Cuttlely scans the native runtime and locally maintained helpers in the current repository. The tagged 1.x guide above describes code scanning on that older branch.
