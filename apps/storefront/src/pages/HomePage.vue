<script setup>
import { onMounted, ref } from "vue"
import { bindPageBusy } from "../lib/page-busy.js"
import { useRoute, useRouter } from "vue-router"
import GroupCard from "../components/GroupCard.vue"
import LoadError from "../components/LoadError.vue"
import ProductCell from "../components/ProductCell.vue"
import LinkArrow from "../components/LinkArrow.vue"
import LuckyBanner from "../components/LuckyBanner.vue"
import SiteBanner from "../components/SiteBanner.vue"
import {
  HOME_GROUPS,
  BACKEND_URL,
  loadShopHomeProducts,
  listShopGroups,
  storeHeaders,
} from "../lib/sdk.js"
import { fetchWithTimeout } from "../lib/shop-fetch.js"

const route = useRoute()
const router = useRouter()
const groups = ref([])
const products = ref([])
const banners = ref([])
const luckySeeds = ref([])
const loading = ref(true)
const error = ref("")
bindPageBusy(loading)

function bannerBySlot(slot) {
  return banners.value.find((item) => item.slot === slot) || null
}

async function loadBanners() {
  const res = await fetchWithTimeout(
    `${BACKEND_URL}/store/banners`,
    { headers: storeHeaders() },
    20000
  )
  if (!res.ok) return []
  const data = await res.json()
  return data.banners || []
}

function redirectLegacyCatalog() {
  const query = {}
  if (typeof route.query.q === "string" && route.query.q.trim()) {
    query.q = route.query.q.trim()
  }
  if (typeof route.query.c === "string" && route.query.c) {
    query.c = route.query.c
  }
  if (route.query.page) query.page = route.query.page
  if (query.q || query.c || query.page) {
    router.replace({ path: "/products", query })
    return true
  }
  return false
}

async function loadHome() {
  loading.value = true
  error.value = ""
  const groupsTask = listShopGroups()
    .then((rows) => {
      groups.value = (rows || []).slice(0, HOME_GROUPS)
    })
    .catch(() => {
      groups.value = []
    })
  const productsTask = loadShopHomeProducts()
    .then((result) => {
      products.value = result.products || []
      luckySeeds.value = result.recommendations || []
    })
    .catch(() => {
      products.value = []
      luckySeeds.value = []
      throw new Error("home catalog")
    })
  const bannersTask = loadBanners()
    .then((rows) => {
      banners.value = rows
    })
    .catch(() => {
      banners.value = []
    })
  const [groupsResult, productsResult] = await Promise.allSettled([
    groupsTask,
    productsTask,
    bannersTask,
  ])
  loading.value = false
  if (productsResult.status === "rejected") {
    error.value = "Не удалось загрузить каталог."
    return
  }
  if (
    groupsResult.status === "rejected" &&
    !products.value.length
  ) {
    error.value = "Не удалось загрузить каталог."
  }
}

onMounted(async () => {
  if (redirectLegacyCatalog()) return
  await loadHome()
})
</script>

<template>
  <div class="home">
    <h1 class="visually-hidden">PrintO.studio</h1>
    <template v-if="!loading">
      <SiteBanner
        v-if="bannerBySlot('home_hero')"
        :banner="bannerBySlot('home_hero')"
      />
      <LoadError
        v-if="error"
        :message="error"
        @retry="loadHome"
      />
      <section v-if="groups.length" class="home-block">
        <div class="section-head">
          <h2 class="section-title">Коллекции</h2>
          <router-link class="section-more" to="/collections">Все коллекции<LinkArrow /></router-link>
        </div>
        <div class="grid">
          <GroupCard v-for="g in groups" :key="g.id" :group="g" />
        </div>
      </section>

      <section v-if="products.length" class="home-block">
        <div class="section-head">
          <h2 class="section-title">Товары</h2>
          <router-link class="section-more" to="/products">Все товары<LinkArrow /></router-link>
        </div>
        <div class="grid">
          <ProductCell v-for="p in products" :key="p.id" :product="p" />
        </div>
      </section>

      <LuckyBanner
        v-if="bannerBySlot('home_lucky') && luckySeeds.length"
        :banner="bannerBySlot('home_lucky')"
        :products="luckySeeds"
      />
      <SiteBanner
        v-if="bannerBySlot('home_catalog')"
        :banner="bannerBySlot('home_catalog')"
      />
      <SiteBanner
        v-if="bannerBySlot('home_custom')"
        :banner="bannerBySlot('home_custom')"
      />
      <SiteBanner
        v-if="bannerBySlot('home_order')"
        :banner="bannerBySlot('home_order')"
      />
      <p v-if="!error && !groups.length && !products.length" class="empty">
        Товаров нет
      </p>
    </template>
  </div>
</template>
