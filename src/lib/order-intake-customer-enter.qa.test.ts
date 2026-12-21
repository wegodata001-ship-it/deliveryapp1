import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CustomerSearchRow } from "@/app/admin/capture/actions";
import { resolveOrderIntakeCustomerCodeEnter } from "@/lib/customer-search-client";

function row(partial: { id: string; code?: string | null; oldCustomerCode?: string | null }): CustomerSearchRow {
  return {
    id: partial.id,
    label: `Customer ${partial.code ?? partial.id}`,
    code: partial.code ?? null,
    customerType: null,
    city: null,
    phone: null,
    oldCustomerCode: partial.oldCustomerCode ?? null,
  };
}

describe("order intake customer code ENTER", () => {
  const existing = row({ id: "c101", code: "101" });

  it("selects an existing customer code", () => {
    assert.deepEqual(resolveOrderIntakeCustomerCodeEnter({ query: "101", rows: [existing] }), {
      action: "pick",
      row: existing,
    });
  });

  it("opens create for a missing customer code", () => {
    assert.deepEqual(resolveOrderIntakeCustomerCodeEnter({ query: "9099", rows: [] }), {
      action: "create",
      code: "9099",
    });
  });

  it("does nothing for an empty code", () => {
    assert.deepEqual(resolveOrderIntakeCustomerCodeEnter({ query: "", rows: [existing] }), { action: "none" });
  });

  it("does not treat a prefix hit as an existing customer", () => {
    assert.deepEqual(
      resolveOrderIntakeCustomerCodeEnter({
        query: "10",
        rows: [existing, row({ id: "c102", code: "102" })],
      }),
      { action: "create", code: "10" },
    );
  });

  it("matches old customer code as existing", () => {
    const legacy = row({ id: "c88", code: "200", oldCustomerCode: "88" });
    assert.deepEqual(resolveOrderIntakeCustomerCodeEnter({ query: "88", rows: [legacy] }), {
      action: "pick",
      row: legacy,
    });
  });
});
