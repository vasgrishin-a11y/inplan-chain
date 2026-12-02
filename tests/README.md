# Dashboard regression tests

Run without installing dependencies (Node.js 18+):

```bash
node --test tests/*.test.js
```

The tests execute the actual inline functions from `index.html`. All fixtures
are synthetic; no production database or credentials are required.

## Manual selection check

1. Open the dashboard and select a location on the graph.
2. Switch **Соседи** on: only the location and its immediate upstream/downstream
   partners should remain. Switch **Цепочка** on: all directed ancestors and
   descendants should remain, but not another supplier's branch through a customer.
3. Enable **По выбранному объекту** below the table tabs. SKU, PDS and resource
   rows should belong to the selected location; transport rows should have it as
   origin or destination. Resource periods must not be collapsed. Warnings should
   mention this location in their machine-readable `locs`.
4. Click a transport label: tables should show that directed relation, including
   parallel lanes/products and resources at its endpoints.
5. Export CSV/XLSX: exports should respect the selected-object table slice.
6. Click empty graph space, press Escape, or clear the focus to remove the
   selection. With no selection, the enabled switch should not hide all data.
7. Reload: the switch preference should persist. On a fresh browser profile it
   defaults to off, with **Цепочка / весь поток** as the default graph scope.
