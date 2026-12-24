<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { bindPageBusy } from "../lib/page-busy.js"
import { useRoute } from "vue-router"
import ProductPhoto from "../components/ProductPhoto.vue"
import PromoField from "../components/PromoField.vue"
import PvzPicker from "../components/PvzPicker.vue"
import ConfirmDialog from "../components/ConfirmDialog.vue"
import LineProduct from "../components/LineProduct.vue"
import { checkoutConfirmFields } from "../lib/checkout-confirm.js"
import {
  CART_QUERY,
  cartState,
  cartTotals,
  linePrices,
  loadCart,
  retrieveCart,
  removeLine,
  setQty,
} from "../lib/cart.js"
import { persistObject } from "../lib/persist.js"
import {
  BACKEND_URL,
  formatPrice,
  sdk,
  shopError,
  storeHeaders,
} from "../lib/sdk.js"
import { legalPages, LEGAL_FALLBACK } from "../lib/legal.js"
import { shopState, loadShopStatus } from "../lib/shop.js"
import { visibleCheckoutShipping } from "../lib/checkout-shipping.js"
import { reportForm } from "../lib/form-valid.js"

const route = useRoute()
const token = computed(() => String(route.params.token || ""))
const isCustom = computed(() => Boolean(token.value))

const busy = ref(false)
const error = ref("")
const legalAccepted = ref(false)
const consentPages = computed(() =>
  (legalPages.value.length ? legalPages.value : LEGAL_FALLBACK).filter(
    (page) => page.enabled !== false
  )
)
const quotedShipping = ref(null)
const shippingQuoteFailed = ref(false)
const deliveryPointMatchFailed = ref(false)
let quoteTimer = 0
let statusTimer = 0
let arrivalTimer = 0
const custom = ref(null)
const customLoading = ref(false)
const pageLoading = ref(true)
bindPageBusy(pageLoading)
const confirmOpen = ref(false)
const form = persistObject("shop_checkout", {
  email: "",
  first_name: "",
  last_name: "",
  phone: "",
  address_1: "",
  city: "",
  postal_code: "",
  ozon_point_id: "",
  ozon_point_name: "",
  ozon_point_address: "",
  ozon_point_lat: "",
  ozon_point_lon: "",
})

const items = computed(() => {
  if (!isCustom.value) return cartState.cart?.items || []
  if (!custom.value) return []
  const itemsAmount = custom.value.items_amount || custom.value.amount || 0
  const discount = custom.value.discount_amount || 0
  return [
    {
      id: custom.value.product_id || "custom",
      title: custom.value.title,
      thumbnail:
        custom.value.product_thumbnail || custom.value.image_urls?.[0] || "",
      product_handle: custom.value.product_handle || "",
      quantity: 1,
      original_total: itemsAmount,
      total: Math.max(0, itemsAmount - discount),
      unit_price: Math.max(0, itemsAmount - discount),
    },
  ]
})

const currency = computed(() =>
  isCustom.value
    ? custom.value?.currency || "rub"
    : cartState.cart?.currency_code || "rub"
)

const totals = computed(() => {
  if (isCustom.value) {
    return {
      items: custom.value?.items_amount || custom.value?.amount || 0,
      discount: custom.value?.discount_amount || 0,
      shipping: custom.value?.shipping_amount || 0,
      other: custom.value?.other_amount || 0,
      total: custom.value?.amount || 0,
    }
  }
  const base = cartTotals(cartState.cart)
  const shipping = visibleCheckoutShipping({
    quoteMode: shopState.ozonQuoteMode,
    quoted: quotedShipping.value,
    cartShipping: base.shipping,
    shopFixedAmount: shopState.ozonFixedAmount,
  })
  const total = Math.max(0, base.items - base.discount + shipping)
  return { ...base, shipping, total }
})

const showPvz = computed(
  () => !isCustom.value || custom.value?.client_picks_pvz === true
)
const postpay = computed(
  () => isCustom.value && custom.value?.pay_on_arrival === true
)
const orderPlaced = computed(() => postpay.value && custom.value?.placed === true)
const waitingArrival = computed(
  () => orderPlaced.value && custom.value?.can_pay !== true
)
const submitLabel = computed(() =>
  postpay.value && !orderPlaced.value
    ? "Оформить"
    : !isCustom.value && totals.value.total <= 0
      ? "Оформить заказ"
      : "Оплатить"
)

const pvzChosen = computed(() => Boolean(form.ozon_point_id))

const shippingLabel = computed(() => {
  if (deliveryPointMatchFailed.value) return "Выберите другой пункт выдачи"
  if (totals.value.shipping) {
    return formatPrice(totals.value.shipping, currency.value)
  }
  if (!showPvz.value) return formatPrice(0, currency.value)
  if (!pvzChosen.value) return "После выбора ПВЗ"
  if (
    shopState.ozonQuoteMode !== "fixed" &&
    !String(form.phone || "").replace(/\D/g, "")
  ) {
    return "Укажите телефон, чтобы посчитать доставку"
  }
  if (shippingQuoteFailed.value) return "Не удалось посчитать доставку"
  return "Считаем доставку…"
})

const extraPhotos = computed(() => {
  if (!custom.value) return []
  const main =
    custom.value.product_thumbnail || custom.value.image_urls?.[0] || ""
  return (custom.value.image_urls || []).filter((url) => url && url !== main)
})

const confirmFields = computed(() =>
  checkoutConfirmFields({
    first_name: form.first_name,
    last_name: form.last_name,
    email: form.email,
    phone: form.phone,
    ozon_point_name: showPvz.value ? form.ozon_point_name : "",
    ozon_point_address: showPvz.value ? form.ozon_point_address : "",
  })
)

const details = computed(() => {
  if (!custom.value) return []
  const note = String(custom.value.quote_note || "").trim()
  const message = String(custom.value.message || "").trim()
  const blocks = []
  if (note) blocks.push(note)
  if (message && message !== note) blocks.push(message)
  return blocks
})

onMounted(async () => {
  try {
  await loadShopStatus()
  statusTimer = window.setInterval(() => {
    loadShopStatus()
  }, 2500)
  window.addEventListener("visibilitychange", loadShopStatus)
  window.addEventListener("focus", loadShopStatus)
  if (!token.value) {
    await loadCart()
    if (form.ozon_point_id) await quoteShipping()
    return
  }
  customLoading.value = true
  try {
    const res = await fetch(
      `${BACKEND_URL}/store/custom-checkout/${encodeURIComponent(token.value)}`,
      { headers: storeHeaders() }
    )
    if (!res.ok) throw new Error("not_found")
    const data = await res.json()
    custom.value = data.checkout
    if (custom.value?.paid) {
      window.location.replace(`/custom-order/pay/${token.value}/success`)
      return
    }
    const saved = custom.value?.placed === true
    if (custom.value?.email && (saved || !form.email)) form.email = custom.value.email
    if (custom.value?.phone && (saved || !form.phone)) form.phone = custom.value.phone
    if (custom.value?.name && (saved || !form.first_name)) {
      const parts = String(custom.value.name).trim().split(/\s+/)
      form.first_name = parts[0] || ""
      if (saved || !form.last_name) form.last_name = parts.slice(1).join(" ")
    }
    if (saved && custom.value?.ozon_point_id) {
      form.ozon_point_id = custom.value.ozon_point_id
      form.ozon_point_name = custom.value.ozon_point_name || ""
      form.ozon_point_address = custom.value.ozon_point_address || ""
    }
  } catch {
    custom.value = null
  } finally {
    customLoading.value = false
  }
  } finally {
    pageLoading.value = false
  }
})

onBeforeUnmount(() => {
  clearInterval(statusTimer)
  clearInterval(arrivalTimer)
  window.removeEventListener("visibilitychange", loadShopStatus)
  window.removeEventListener("focus", loadShopStatus)
})

async function reloadCustomCheckout() {
  if (!token.value) return
  try {
    const res = await fetch(
      `${BACKEND_URL}/store/custom-checkout/${encodeURIComponent(token.value)}`,
      { headers: storeHeaders() }
    )
    if (!res.ok) return
    const data = await res.json()
    if (data.checkout) custom.value = data.checkout
  } catch {
    /* страница останется как есть */
  }
}

watch(waitingArrival, (wait) => {
  clearInterval(arrivalTimer)
  arrivalTimer = 0
  if (!wait) return
  arrivalTimer = window.setInterval(() => {
    reloadCustomCheckout()
  }, 30000)
})

watch(
  () => [shopState.ozonQuoteMode, shopState.ozonFixedAmount],
  () => {
    if (shopState.ozonQuoteMode === "fixed") {
      shippingQuoteFailed.value = false
    }
    if (form.ozon_point_id) quoteShipping()
  }
)

function pointCity(address) {
  const text = String(address || "")
  const match = text.match(
    /(г\.|город|пос\.|пгт|д\.|дер\.|село)\s*([^,]+)/i
  )
  if (match) return match[2].trim()
  return text.split(",")[0]?.trim() || "Россия"
}

async function quoteShipping(point = {
  id: form.ozon_point_id,
  address: form.ozon_point_address,
  lat: Number(form.ozon_point_lat),
  lon: Number(form.ozon_point_lon),
}) {
  if (isCustom.value || !cartState.cart?.id || !point.id) return
  shippingQuoteFailed.value = false
  deliveryPointMatchFailed.value = false
  try {
    const res = await fetch(`${BACKEND_URL}/store/ozon/quote`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...storeHeaders(),
      },
      body: JSON.stringify({
        cart_id: cartState.cart.id,
        point_id: point.id,
        point_address: point.address,
        lat: Number.isFinite(point.lat) ? point.lat : undefined,
        lon: Number.isFinite(point.lon) ? point.lon : undefined,
        phone: form.phone,
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (data.delivery_point_match_failed === true) {
      deliveryPointMatchFailed.value = true
      shippingQuoteFailed.value = true
      quotedShipping.value = null
      return
    }
    const amount = Number(data.amount)
    if (res.ok && amount > 0) {
      quotedShipping.value = amount
      shippingQuoteFailed.value = false
    } else if (shopState.ozonQuoteMode === "fixed") {
      quotedShipping.value = shopState.ozonFixedAmount || null
      shippingQuoteFailed.value = false
    } else {
      quotedShipping.value = null
      shippingQuoteFailed.value = true
    }
    if (res.ok) await loadCart()
  } catch {
    if (shopState.ozonQuoteMode === "fixed") {
      shippingQuoteFailed.value = false
      return
    }
    quotedShipping.value = null
    shippingQuoteFailed.value = true
  }
}

async function onPvz(point) {
  form.ozon_point_id = String(point.id)
  form.ozon_point_name = point.name || ""
  form.ozon_point_address = point.address || ""
  form.ozon_point_lat = String(point.lat || "")
  form.ozon_point_lon = String(point.lon || "")
  form.address_1 = point.address || ""
  form.city = point.city || form.city
  error.value = ""
  quotedShipping.value = null
  await quoteShipping({
    id: String(point.id),
    address: point.address,
    lat: Number(point.lat),
    lon: Number(point.lon),
  })
}

watch(
  () => form.phone,
  () => {
    if (!pvzChosen.value) return
    clearTimeout(quoteTimer)
    quoteTimer = setTimeout(() => {
      quoteShipping()
    }, 400)
  }
)

async function payCart() {
  const address = {
    first_name: form.first_name,
    last_name: form.last_name,
    phone: form.phone,
    address_1: form.ozon_point_address || form.address_1,
    address_2: form.ozon_point_name,
    company: form.ozon_point_id,
    city: form.city || pointCity(form.ozon_point_address),
    postal_code: form.postal_code || "000000",
    country_code: "ru",
  }
  let { cart } = await sdk.store.cart.update(
    cartState.cart.id,
    {
    email: form.email,
    shipping_address: address,
    billing_address: address,
    metadata: {
      ozon_point_id: form.ozon_point_id,
      ozon_point_name: form.ozon_point_name,
      ozon_point_address: form.ozon_point_address,
      ozon_point_lat: form.ozon_point_lat,
      ozon_point_lon: form.ozon_point_lon,
      ozon_shipping_amount: quotedShipping.value,
      legal_accepted: true,
      legal_accepted_at: new Date().toISOString(),
    },
    },
    CART_QUERY
  )
  const options = await sdk.store.fulfillment.listCartOptions({
    cart_id: cart.id,
  })
  const shipping = options.shipping_options?.[0]
  if (shipping) {
    const added = await sdk.store.cart.addShippingMethod(
      cart.id,
      {
        option_id: shipping.id,
      },
      CART_QUERY
    )
    cart = added.cart
  }
  if (form.ozon_point_id) {
    const quoteResponse = await fetch(`${BACKEND_URL}/store/ozon/quote`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...storeHeaders(),
      },
      body: JSON.stringify({
        cart_id: cart.id,
        point_id: form.ozon_point_id,
        point_address: form.ozon_point_address,
        lat: Number(form.ozon_point_lat),
        lon: Number(form.ozon_point_lon),
        phone: form.phone,
      }),
    })
    const quoteResult = await quoteResponse.json().catch(() => ({}))
    if (quoteResult.delivery_point_match_failed === true) {
      throw new Error(
        "Доставка в выбранный пункт недоступна. Выберите другой пункт выдачи."
      )
    }
    cart = await retrieveCart(cart.id)
  }
  if (Number(cart.total) <= 0) {
    window.location.href = "/checkout/success"
    return
  }
  const { payment_collection } = await sdk.store.payment.initiatePaymentSession(
    cart,
    {
      provider_id: "pp_tbank_tbank",
      data: {
        cart_id: cart.id,
        email: form.email,
        phone: form.phone,
        legal_accepted: true,
      },
    }
  )
  const sessions = payment_collection?.payment_sessions || []
  const session =
    sessions.find((item) => item.provider_id === "pp_tbank_tbank") ||
    sessions[0]
  const payUrl = session?.data?.PaymentURL
  if (!payUrl) throw new Error("pay_failed")
  window.location.href = String(payUrl)
}

function customBuyerBody() {
  return {
    name: [form.first_name, form.last_name].filter(Boolean).join(" "),
    email: form.email,
    phone: form.phone,
    ozon_point_id: form.ozon_point_id,
    ozon_point_name: form.ozon_point_name,
    ozon_point_address: form.ozon_point_address,
    legal_accepted: true,
  }
}

async function placeCustom() {
  const res = await fetch(
    `${BACKEND_URL}/store/custom-checkout/${encodeURIComponent(token.value)}/place`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...storeHeaders(),
      },
      body: JSON.stringify(customBuyerBody()),
    }
  )
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.checkout) {
    throw new Error(data.message || "place_failed")
  }
  custom.value = data.checkout
  confirmOpen.value = false
}

async function payCustom() {
  const res = await fetch(
    `${BACKEND_URL}/store/custom-checkout/${encodeURIComponent(token.value)}/pay`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...storeHeaders(),
      },
      body: JSON.stringify(customBuyerBody()),
    }
  )
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.payment_url) {
    throw new Error(data.message || "pay_failed")
  }
  window.location.href = String(data.payment_url)
}

async function submit(event) {
  event.preventDefault()
  if (!reportForm(event.currentTarget)) return
  if (waitingArrival.value) {
    error.value = "Оплатить можно, когда заказ приедет в пункт выдачи."
    return
  }
  if (shopState.ordersClosed) {
    error.value = shopState.ordersMessage
    return
  }
  if (!legalAccepted.value) {
    error.value = "Примите условия магазина"
    return
  }
  if (showPvz.value && !form.ozon_point_id) {
    error.value = "Выберите пункт выдачи Ozon"
    document.querySelector(".pvz")?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    })
    return
  }
  if (!isCustom.value && deliveryPointMatchFailed.value) {
    error.value = "Доставка в выбранный пункт недоступна. Выберите другой пункт выдачи."
    document.querySelector(".pvz")?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    })
    return
  }
  if (
    showPvz.value &&
    !shopState.ozonConfigured &&
    shopState.ozonQuoteMode !== "fixed"
  ) {
    error.value = "Сейчас нельзя оформить доставку. Попробуйте позже."
    return
  }
  if (!isCustom.value && !cartState.cart?.id) {
    error.value = "Корзина пуста"
    return
  }
  error.value = ""
  confirmOpen.value = true
}

async function confirmPay() {
  if (busy.value) return
  busy.value = true
  error.value = ""
  try {
    if (isCustom.value) {
      if (postpay.value && !custom.value?.placed) await placeCustom()
      else await payCustom()
    } else await payCart()
  } catch (e) {
    error.value = shopError(e, "Не удалось оформить заказ")
    confirmOpen.value = false
  } finally {
    busy.value = false
  }
}

const empty = computed(() => {
  if (isCustom.value) return !customLoading.value && !custom.value
  return !cartState.cart?.items?.length
})
</script>

<template>
  <div class="checkout">
    <h1 class="product-title">Оформление</h1>
    <template v-if="customLoading" />
    <p v-else-if="empty" class="empty">
      {{ isCustom ? "Ссылка недействительна или ещё не сформирована." : "Корзина пуста" }}
    </p>
    <form v-else class="checkout-layout" @submit="submit">
      <div class="checkout-items">
        <h2>Заказ</h2>
        <div v-for="item in items" :key="item.id" class="line">
          <LineProduct :item="item">
            <div>
            <div class="card-title">{{ item.title }}</div>
            <p
              v-if="item.variant?.title && item.variant.title !== 'Default'"
              class="muted"
            >
              {{ item.variant.title }}
            </p>
            <div class="card-meta">
              <span
                v-if="linePrices(item).onSale"
                class="price-was"
              >{{ formatPrice(linePrices(item).original, currency) }}</span>
              {{ formatPrice(linePrices(item).current, currency) }}
            </div>
            </div>
          </LineProduct>
          <div v-if="!isCustom" class="qty">
              <button
                type="button"
                :disabled="cartState.busy"
                @click="setQty(item.id, item.quantity - 1)"
              >
                −
              </button>
              <span>{{ item.quantity }}</span>
              <button
                type="button"
                :disabled="cartState.busy"
                @click="setQty(item.id, item.quantity + 1)"
              >
                +
              </button>
              <button
                type="button"
                :disabled="cartState.busy"
                @click="removeLine(item.id)"
              >
                Удалить
              </button>
            </div>
        </div>
        <p
          v-for="(block, index) in details"
          :key="index"
          class="muted"
          style="white-space: pre-wrap"
        >
          {{ block }}
        </p>
        <div v-if="extraPhotos.length" class="custom-pay-photos">
          <div v-for="url in extraPhotos" :key="url" class="matte">
            <ProductPhoto :src="url" alt="" />
          </div>
        </div>
        <p v-if="!isCustom && cartState.error" class="err">{{ cartState.error }}</p>
        <PromoField
          v-if="!orderPlaced && !custom?.gift_card_amount"
          :token="isCustom ? token : ''"
          :promo-code="custom?.promo_code || ''"
          @applied="custom = $event"
        />
        <div class="totals">
          <div>
            <span>Товары</span>
            <span>{{ formatPrice(totals.items, currency) }}</span>
          </div>
          <div v-if="totals.discount">
            <span>Скидка</span>
            <span>−{{ formatPrice(totals.discount, currency) }}</span>
          </div>
          <div v-if="showPvz || totals.shipping">
            <span>Доставка</span>
            <span>{{ shippingLabel }}</span>
          </div>
          <div v-if="totals.other">
            <span>Ещё</span>
            <span>{{ formatPrice(totals.other, currency) }}</span>
          </div>
          <div class="checkout-total">
            <span>Итого</span>
            <span>{{ formatPrice(totals.total, currency) }}</span>
          </div>
        </div>
      </div>
      <div class="form checkout-fields">
        <label>Email <input v-model="form.email" type="email" required autocomplete="email" :disabled="orderPlaced" /></label>
        <label>Имя <input v-model="form.first_name" required autocomplete="given-name" :disabled="orderPlaced" /></label>
        <label>Фамилия <input v-model="form.last_name" required autocomplete="family-name" :disabled="orderPlaced" /></label>
        <label>Телефон <input v-model="form.phone" type="tel" required autocomplete="tel" :disabled="orderPlaced" /></label>
        <p class="muted">Укажите телефон аккаунта Ozon. На него заказ появится в приложении.</p>
      </div>
      <div class="checkout-pvz">
        <PvzPicker
          v-if="showPvz && !orderPlaced"
          :phone="form.phone"
          :provider="isCustom ? 'delivery_api' : 'seller'"
          :selected-id="form.ozon_point_id"
          :selected-lat="form.ozon_point_lat"
          :selected-lon="form.ozon_point_lon"
          @select="onPvz"
        />
        <p v-if="showPvz && form.ozon_point_id" class="muted">
          Пункт выдачи: {{ form.ozon_point_name }}. {{ form.ozon_point_address }}
        </p>
        <p v-if="waitingArrival" class="muted">
          Оплатить можно, когда заказ приедет в пункт выдачи.
        </p>
        <label class="check">
          <input v-model="legalAccepted" type="checkbox" required />
          <span>
            Оформляя заказ, принимаю
            <template v-for="(page, index) in consentPages" :key="page.slug">
              <router-link :to="`/${page.slug}`" target="_blank">{{
                page.title.toLowerCase()
              }}</router-link>
              <template v-if="index < consentPages.length - 2">, </template>
              <template v-else-if="index === consentPages.length - 2">
                и
              </template>
            </template>.
          </span>
        </label>
        <p v-if="shopState.ordersClosed" class="muted">{{ shopState.ordersMessage }}</p>
        <p v-if="error" class="err">{{ error }}</p>
        <button
          v-if="!waitingArrival"
          class="btn"
          type="submit"
          :disabled="busy || cartState.busy || shopState.ordersClosed"
        >
          {{ submitLabel }}
        </button>
      </div>
    </form>
    <ConfirmDialog
      v-if="confirmOpen"
      :title="postpay && !orderPlaced ? 'Проверьте данные' : 'Проверьте заказ'"
      :confirm-label="submitLabel"
      :busy-label="postpay && !orderPlaced ? 'Оформление' : 'Оплата'"
      :busy="busy"
      @close="confirmOpen = false"
      @confirm="confirmPay"
    >
      <div v-for="item in items" :key="item.id" class="line">
        <LineProduct :item="item">
          <div>
          <div class="card-title">{{ item.title }}</div>
          <p class="muted">{{ item.quantity }} шт.</p>
          <div class="card-meta">
            {{ formatPrice(linePrices(item).current, currency) }}
          </div>
          </div>
        </LineProduct>
      </div>
      <dl class="confirm-rows">
        <div v-for="field in confirmFields" :key="field.label" class="confirm-row">
          <dt>{{ field.label }}</dt>
          <dd>{{ field.value }}</dd>
        </div>
      </dl>
      <div class="totals">
        <div>
          <span>Товары</span>
          <span>{{ formatPrice(totals.items, currency) }}</span>
        </div>
        <div v-if="totals.discount">
          <span>Скидка</span>
          <span>−{{ formatPrice(totals.discount, currency) }}</span>
        </div>
        <div v-if="showPvz || totals.shipping">
          <span>Доставка</span>
          <span>{{ shippingLabel }}</span>
        </div>
        <div v-if="totals.other">
          <span>Ещё</span>
          <span>{{ formatPrice(totals.other, currency) }}</span>
        </div>
        <div class="checkout-total">
          <span>Итого</span>
          <span>{{ formatPrice(totals.total, currency) }}</span>
        </div>
      </div>
    </ConfirmDialog>
  </div>
</template>
