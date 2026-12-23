# Isolated MyOrca App Identity

We give `MyOrca` an independent product name (`MyOrca`), Bundle ID (`com.yzb.my-orca`), and isolated user data directory (`~/Library/Application Support/MyOrca`) without modifying official `/Applications/Orca.app` or `/usr/local/bin/orca`. Official online update checks and official CLI path registration are also disabled/isolated via `IS_OFFICIAL_ORCA_DISTRIBUTION = false`. Upstream `HEAD` is more than 1,250 commits ahead of the installed official build, so sharing state or daemon protocols risks silent corruption and prevents safe side-by-side execution.

## Considered Options

- **Sharing official Orca's workspaces and userData directory**: Rejected due to state schema and daemon protocol divergence across more than 1,250 commits, as well as the inability to run both apps safely at the same time.
