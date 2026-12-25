import { shopOrderDeclaredValue } from "../shop-order-view"

describe("shopOrderDeclaredValue", () => {
  it("keeps the catalog item value when a promotion leaves only shipping to pay", () => {
    expect(
      shopOrderDeclaredValue({
        total: 100,
        shipping_total: 100,
        metadata: { ozon_shipping_amount: 100 },
        items: [
          {
            quantity: 1,
            unit_price: 1699,
            subtotal: 1699,
            total: 0,
          },
        ],
      })
    ).toBe(1699)
  })

  it("reads Medusa money objects on item prices", () => {
    expect(
      shopOrderDeclaredValue({
        total: { value: "100", precision: 20 },
        metadata: { ozon_shipping_amount: 100 },
        items: [
          {
            quantity: 2,
            unit_price: { numeric: 899 },
            total: { value: "0", precision: 20 },
          },
        ],
      })
    ).toBe(1798)
  })

  it("falls back to paid goods when item prices are missing", () => {
    expect(
      shopOrderDeclaredValue({
        total: 1899,
        metadata: { ozon_shipping_amount: 100 },
        items: [],
      })
    ).toBe(1799)
  })
})
