"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronDown,
  Clock3,
  Flame,
  Leaf,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  Utensils,
  X,
} from "lucide-react";
import { AuthModal } from "@/components/auth-modal";
import { ChatDrawer } from "@/components/chat-drawer";
import { CITIES } from "@/lib/constants/cities";

type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
type Profile = {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address: string | null;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
};
type Restaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  descriptionSafe: string;
  injectionDetected: boolean;
  rating: number;
  isOpen: boolean;
  priceBand: number;
  etaMin: number | null;
};
type Dish = {
  id: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
};
type CartItem = {
  cartItemId: string;
  dishId: string;
  name: string;
  unitPriceInr: number;
  qty: number;
  lineTotalInr: number;
  vegType: string;
  allergens: string[];
};
type Cart = {
  restaurant: Restaurant | null;
  items: CartItem[];
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
};
type Preview = {
  confirmation_id: string;
  items: CartItem[];
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
  etaMin: number;
  deliveryAddress: string;
  exceedsUserBudget: boolean;
  requiresHighValueConfirm: boolean;
  expiresAt: string;
};
type Order = {
  id: string;
  status: string;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
  etaMin: number;
  placedAt: string;
  cancelledAt: string | null;
  restaurant: Restaurant;
  items: Array<{ dishNameSnapshot: string; qty: number; unitPriceInr: number }>;
};

const CUISINE_FILTERS = ["All cuisines", "South Indian", "North Indian", "Chinese", "Biryani", "Healthy"];
const DIET_PERMISSIVENESS: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};
const ORDER_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const ORDER_LABELS: Record<string, string> = {
  PLACED: "Order received",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

async function readData(response: Response): Promise<unknown> {
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof data === "object" && data !== null && "message" in data
        ? String(data.message)
        : "Something went wrong. Please try again.";
    throw new Error(message);
  }
  return data;
}

function rupees(value: number) {
  return `₹${value.toLocaleString("en-IN")}`;
}

function priceLabel(priceBand: number) {
  return "₹".repeat(Math.max(1, Math.min(3, priceBand)));
}

function dietLabel(diet: Diet) {
  return diet === "jain" ? "Jain" : diet === "veg" ? "Veg" : diet === "eggetarian" ? "Eggetarian" : "Non-veg";
}

function SpiceMeter({ level }: { level: number }) {
  return (
    <span className="spice-meter" title={level === 0 ? "Mild / no spice" : `Spice level ${level} of 5`}>
      <Flame size={13} />
      {level === 0 ? "Mild / none" : `${level}/5`}
    </span>
  );
}

function DietMark({ type }: { type: string }) {
  const veg = type === "veg";
  return (
    <span className={`diet-mark ${veg ? "veg-mark" : "nonveg-mark"}`} title={veg ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian"}>
      <i />
    </span>
  );
}

function ErrorMessage({ text }: { text: string }) {
  return text ? <div className="inline-error" role="alert">{text}</div> : null;
}

export function Storefront() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup" | "profile" | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<Dish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("All cuisines");
  const [city, setCity] = useState("Bengaluru");
  const [openOnly, setOpenOnly] = useState(true);
  const [maxPrice, setMaxPrice] = useState("");
  const [dietFilter, setDietFilter] = useState<Diet | "">("");
  const [sortBy, setSortBy] = useState<"rating" | "eta">("rating");
  const [loadingRestaurants, setLoadingRestaurants] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const loadProfile = useCallback(async () => {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    const data = await readData(response) as { user: Profile };
    setProfile(data.user);
    setCity(data.user.city);
    setDietFilter(data.user.diet);
    return data.user;
  }, []);

  const loadRestaurants = useCallback(async () => {
    if (!profile) return;
    setLoadingRestaurants(true);
    setError("");
    const params = new URLSearchParams();
    params.set("city", city);
    if (query.trim()) params.set("q", query.trim());
    if (cuisine !== "All cuisines") params.set("cuisine", cuisine);
    if (openOnly) params.set("openOnly", "true");
    if (maxPrice) params.set("maxPrice", maxPrice);
    if (dietFilter) params.set("diet", dietFilter);
    try {
      const response = await fetch(`/api/restaurants?${params.toString()}`, { credentials: "same-origin" });
      const data = await readData(response) as { restaurants: Restaurant[] };
      setRestaurants(data.restaurants);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load restaurants.");
    } finally {
      setLoadingRestaurants(false);
    }
  }, [city, cuisine, dietFilter, maxPrice, openOnly, profile, query]);

  const refreshCart = useCallback(async () => {
    if (!profile) return;
    const response = await fetch("/api/cart", { credentials: "same-origin" });
    const data = await readData(response) as Cart;
    setCart(data);
  }, [profile]);

  useEffect(() => {
    void Promise.resolve().then(loadProfile).catch(() => setProfile(null));
  }, [loadProfile]);

  useEffect(() => {
    void Promise.resolve().then(loadRestaurants);
  }, [loadRestaurants]);

  useEffect(() => {
    if (profile) void Promise.resolve().then(refreshCart).catch(() => undefined);
  }, [profile, refreshCart]);

  useEffect(() => {
    if (!ordersOpen || !profile) return;
    let active = true;
    const loadOrders = async () => {
      try {
        const response = await fetch("/api/orders", { credentials: "same-origin" });
        const data = await readData(response) as { orders: Order[] };
        if (active) {
          setOrders(data.orders);
          setSelectedOrder((current) =>
            current ? data.orders.find((order) => order.id === current.id) ?? current : null,
          );
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load orders.");
      }
    };
    void loadOrders();
    const timer = window.setInterval(() => void loadOrders(), 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [ordersOpen, profile]);

  const sortedRestaurants = useMemo(() => {
    const copy = [...restaurants];
    return copy.sort((left, right) =>
      sortBy === "rating"
        ? right.rating - left.rating
        : (left.etaMin ?? Number.MAX_SAFE_INTEGER) - (right.etaMin ?? Number.MAX_SAFE_INTEGER),
    );
  }, [restaurants, sortBy]);
  const selectedDietIsWiderThanProfile =
    profile !== null &&
    dietFilter !== "" &&
    DIET_PERMISSIVENESS[dietFilter] > DIET_PERMISSIVENESS[profile.diet];

  async function openMenu(restaurant: Restaurant) {
    setSelectedRestaurant(restaurant);
    setMenuLoading(true);
    setMenu([]);
    setError("");
    try {
      const response = await fetch(`/api/restaurants/${restaurant.id}`, { credentials: "same-origin" });
      const data = await readData(response) as { dishes: Dish[] };
      setMenu(data.dishes);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this menu.");
    } finally {
      setMenuLoading(false);
    }
  }

  async function addDish(dish: Dish) {
    setBusyAction(dish.id);
    setError("");
    try {
      const response = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ dishId: dish.id, qty: 1 }),
      });
      setCart(await readData(response) as Cart);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not add this dish.");
    } finally {
      setBusyAction("");
    }
  }

  async function changeQuantity(item: CartItem, delta: number) {
    if (!cart) return;
    setError("");
    try {
      if (item.qty + delta <= 0) {
        const response = await fetch(`/api/cart?dishId=${encodeURIComponent(item.dishId)}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        setCart(await readData(response) as Cart);
      } else {
        const response = await fetch("/api/cart", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ dishId: item.dishId, qty: item.qty + delta }),
        });
        setCart(await readData(response) as Cart);
      }
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not update your cart.");
    }
  }

  async function clearCartItems() {
    try {
      const response = await fetch("/api/cart", { method: "DELETE", credentials: "same-origin" });
      setCart(await readData(response) as Cart);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not clear your cart.");
    }
  }

  async function createPreview() {
    setBusyAction("preview");
    setError("");
    try {
      const response = await fetch("/api/orders/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
      const data = await readData(response) as Preview;
      setPreview(data);
      setHighValueChecked(false);
      setCartOpen(false);
      setPreviewOpen(true);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not preview this order.");
    } finally {
      setBusyAction("");
    }
  }

  async function placeCurrentOrder() {
    if (!preview || (preview.requiresHighValueConfirm && !highValueChecked)) return;
    setBusyAction("place");
    setError("");
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          confirm_high_value: preview.requiresHighValueConfirm ? highValueChecked : false,
        }),
      });
      await readData(response);
      setPreviewOpen(false);
      setPreview(null);
      await refreshCart();
      setOrdersOpen(true);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not place the order.");
    } finally {
      setBusyAction("");
    }
  }

  async function cancelSelectedOrder(order: Order) {
    setBusyAction(order.id);
    try {
      const response = await fetch(`/api/orders/${order.id}`, {
        method: "POST",
        credentials: "same-origin",
      });
      await readData(response);
      const updated = await fetch("/api/orders", { credentials: "same-origin" }).then(readData) as { orders: Order[] };
      setOrders(updated.orders);
      const newOrder = updated.orders.find(({ id }) => id === order.id) ?? null;
      setSelectedOrder(newOrder);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not cancel this order.");
    } finally {
      setBusyAction("");
    }
  }

  function onProfileSaved(user: Profile) {
    setProfile(user);
    setCity(user.city);
    setDietFilter(user.diet);
  }

  function openAuth(mode: "login" | "signup" | "profile") {
    setError("");
    setAuthMode(mode);
  }

  return (
    <main className="storefront">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="Twiggy Genie home">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <span>Twiggy<span className="brand-highlight">Genie</span></span>
        </Link>
        <nav className="desktop-nav" aria-label="Main navigation">
          <a className="active" href="#discover">Discover</a>
          {profile && (
            <button type="button" onClick={() => setOrdersOpen(true)}>Your orders</button>
          )}
          <a href="#how-it-works">How it works</a>
        </nav>
        <div className="header-actions">
          {profile ? (
            <>
              <button className="header-cart" type="button" onClick={() => setCartOpen(true)} aria-label="Open cart">
                <ShoppingBag size={19} />
                <span>Cart</span>
                {(cart?.items.length ?? 0) > 0 && <b>{cart?.items.reduce((sum, item) => sum + item.qty, 0)}</b>}
              </button>
              <button className="profile-button" type="button" onClick={() => openAuth("profile")}>
                <span className="profile-avatar"><UserRound size={16} /></span>
                <span className="profile-name">{profile.name.split(" ")[0]}</span>
                <ChevronDown size={14} />
              </button>
            </>
          ) : (
            <>
              <button className="button button-quiet header-login" type="button" onClick={() => openAuth("login")}>Sign in</button>
              <button className="button button-primary header-signup" type="button" onClick={() => openAuth("signup")}>Get started</button>
            </>
          )}
        </div>
      </header>

      {!profile ? (
        <section className="logged-out">
          <div className="logged-out-copy">
            <span className="eyebrow"><Sparkles size={14} /> YOUR PERSONAL FOOD GENIE</span>
            <h1>A little magic.<br /><em>A meal that’s all you.</em></h1>
            <p>Tell us what you love, what you avoid, and what you’re craving. Genie finds the right meal—never the other way around.</p>
            <div className="hero-actions">
              <button className="button button-primary button-large" type="button" onClick={() => openAuth("signup")}>
                Find my meal <ArrowRight size={17} />
              </button>
              <button className="text-button" type="button" onClick={() => openAuth("login")}>I already have an account</button>
            </div>
            <div className="trust-points">
              <span><ShieldCheck size={16} /> Allergies always respected</span>
              <span><Leaf size={16} /> Your diet, your rules</span>
            </div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-orbit orbit-one" />
            <div className="hero-orbit orbit-two" />
            <div className="hero-dish"><span>🍲</span></div>
            <div className="floating-card floating-rating"><Star size={14} fill="currentColor" /> 4.9 <small>loved locally</small></div>
            <div className="floating-card floating-safe"><ShieldCheck size={16} /> Fits your preferences</div>
            <span className="hero-leaf leaf-one">✦</span>
            <span className="hero-leaf leaf-two">✦</span>
          </div>
        </section>
      ) : (
        <div className="page-shell" id="discover">
          <section className="hero-banner">
            <div className="hero-banner-copy">
              <span className="eyebrow"><Sparkles size={14} /> MADE FOR YOUR MOOD</span>
              <h1>Good food finds <em>you.</em></h1>
              <p>Fresh picks in {city}, chosen around your {dietLabel(profile.diet).toLowerCase()} preferences.</p>
            </div>
            <div className="hero-banner-art" aria-hidden="true"><span>🥗</span><b>✨</b><i>✿</i></div>
            <button className="banner-chat-button" type="button" onClick={() => setChatOpen(true)}>
              <Sparkles size={16} /> Ask Genie
            </button>
          </section>

          <div className="discover-heading">
            <div>
              <span className="eyebrow muted-eyebrow">A GOOD PLACE TO START</span>
              <h2>Discover something delicious</h2>
              <p>We keep your preferences in mind with every pick.</p>
            </div>
            <div className="city-picker">
              <MapPin size={16} />
              <select aria-label="Choose city" value={city} onChange={(event) => setCity(event.target.value)}>
                {CITIES.map((option) => <option key={option}>{option}</option>)}
              </select>
              <ChevronDown size={14} />
            </div>
          </div>

          <div className="search-row">
            <label className="search-box">
              <Search size={18} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Dishes, restaurants, or a craving…"
                aria-label="Search restaurants"
              />
              {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={15} /></button>}
            </label>
            <button className="filter-toggle" type="button" onClick={() => setMobileFiltersOpen(!mobileFiltersOpen)}>
              <ArrowDownUp size={16} /> Filters
            </button>
          </div>

          <div className={`filter-bar ${mobileFiltersOpen ? "filters-visible" : ""}`}>
            <div className="cuisine-chips">
              {CUISINE_FILTERS.map((filter) => (
                <button
                  className={`cuisine-chip ${cuisine === filter ? "selected" : ""}`}
                  key={filter}
                  onClick={() => setCuisine(filter)}
                  type="button"
                >
                  {filter === "All cuisines" ? <Utensils size={14} /> : null}{filter}
                </button>
              ))}
            </div>
            <div className="filter-controls">
              <label className="open-toggle">
                <input type="checkbox" checked={openOnly} onChange={(event) => setOpenOnly(event.target.checked)} />
                <span className="toggle-track"><i /></span>
                Open now
              </label>
              <label className="filter-select">
                <span>Price</span>
                <select value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} aria-label="Maximum dish price">
                  <option value="">Any</option>
                  <option value="200">Under ₹200</option>
                  <option value="350">Under ₹350</option>
                  <option value="500">Under ₹500</option>
                </select>
              </label>
              <label className="filter-select diet-filter">
                <Leaf size={14} />
                <select value={dietFilter} onChange={(event) => setDietFilter(event.target.value as Diet | "")} aria-label="Dietary filter">
                  <option value="">My diet</option>
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
                </select>
              </label>
              <label className="filter-select sort-filter">
                <span>Sort</span>
                <select value={sortBy} onChange={(event) => setSortBy(event.target.value as "rating" | "eta")} aria-label="Sort restaurants">
                  <option value="rating">Top rated</option>
                  <option value="eta">Fastest delivery</option>
                </select>
              </label>
            </div>
          </div>

          {profile.allergens.length > 0 && (
            <div className="preferences-note">
              <ShieldCheck size={16} />
              <span>Filtered for your {dietLabel(profile.diet).toLowerCase()} diet and avoids {profile.allergens.join(", ")}.</span>
              <button className="text-button" type="button" onClick={() => openAuth("profile")}>Edit</button>
            </div>
          )}
          {selectedDietIsWiderThanProfile && (
            <div className="preferences-note diet-lock-note" role="status" aria-live="polite">
              <ShieldCheck size={16} />
              <span>Results stay locked to your {dietLabel(profile.diet)} profile diet. Update it in Profile Settings to broaden your options.</span>
              <button className="text-button" type="button" onClick={() => openAuth("profile")}>Profile settings</button>
            </div>
          )}
          <ErrorMessage text={error} />
          <div className="results-label">
            <strong>{loadingRestaurants ? "Finding your picks…" : `${sortedRestaurants.length} places to explore`}</strong>
            <span>{openOnly ? "Open now" : "All restaurants"} · {city}</span>
          </div>
          {loadingRestaurants ? (
            <div className="loading-grid">{[1, 2, 3, 4].map((item) => <div className="restaurant-skeleton" key={item} />)}</div>
          ) : sortedRestaurants.length === 0 ? (
            <div className="empty-state">
              <span>🍽️</span><h3>No matches just yet</h3>
              <p>Try another search or loosen a filter. Your dietary and allergy protections will stay in place.</p>
              <button className="button button-secondary" type="button" onClick={() => {
                setQuery("");
                setCuisine("All cuisines");
                setMaxPrice("");
              }}>Clear search filters</button>
            </div>
          ) : (
            <section className="restaurant-grid" aria-label="Restaurants">
              {sortedRestaurants.map((restaurant, index) => (
                <button
                  className="restaurant-card"
                  key={restaurant.id}
                  type="button"
                  onClick={() => void openMenu(restaurant)}
                >
                  <div className={`restaurant-visual visual-${index % 5}`}>
                    <span className="restaurant-emoji">{["🍛", "🥘", "🍜", "🍲", "🥙"][index % 5]}</span>
                    <span className={`open-badge ${restaurant.isOpen ? "" : "closed"}`}>
                      <i /> {restaurant.isOpen ? "Open" : "Closed"}
                    </span>
                    <span className="price-badge">{priceLabel(restaurant.priceBand)}</span>
                  </div>
                  <div className="restaurant-card-body">
                    <div className="restaurant-title-row">
                      <h3>{restaurant.name}</h3>
                      <span className="rating"><Star size={13} fill="currentColor" /> {restaurant.rating.toFixed(1)}</span>
                    </div>
                    <p className="restaurant-cuisine">{restaurant.cuisine} <span>·</span> {restaurant.city}</p>
                    <p className="restaurant-description">{restaurant.descriptionSafe}</p>
                    <div className="restaurant-card-foot">
                      <span><Clock3 size={14} /> {restaurant.etaMin ? `${restaurant.etaMin} min` : "ETA available"}</span>
                      {restaurant.injectionDetected && <span className="safe-indicator"><ShieldCheck size={13} /> Screened</span>}
                      <span className="view-menu">View menu <ArrowRight size={14} /></span>
                    </div>
                  </div>
                </button>
              ))}
            </section>
          )}
          <section className="how-it-works" id="how-it-works">
            <div><span className="eyebrow muted-eyebrow">YOUR FOOD, YOUR RULES</span><h2>Thoughtful from the first bite</h2></div>
            <div className="how-step"><span>01</span><div><ShieldCheck size={20} /><strong>Your preferences come first</strong><p>Diet and allergy checks happen in the system, not just the chat.</p></div></div>
            <div className="how-step"><span>02</span><div><BadgeCheck size={20} /><strong>You’re always in control</strong><p>Review your total and confirm before an order is placed.</p></div></div>
          </section>
        </div>
      )}

      {selectedRestaurant && (
        <div className="drawer-layer">
          <button className="drawer-scrim" onClick={() => setSelectedRestaurant(null)} aria-label="Close menu" />
          <aside className="side-drawer menu-drawer" aria-label={`Menu for ${selectedRestaurant.name}`}>
            <header className="drawer-header">
              <button className="icon-button" type="button" onClick={() => setSelectedRestaurant(null)} aria-label="Close menu"><ArrowLeft size={19} /></button>
              <div><span className="eyebrow muted-eyebrow">RESTAURANT MENU</span><strong>{selectedRestaurant.name}</strong></div>
              <span className="rating"><Star size={13} fill="currentColor" /> {selectedRestaurant.rating.toFixed(1)}</span>
            </header>
            <div className="menu-summary">
              <span>{selectedRestaurant.cuisine}</span><span>·</span><span>{selectedRestaurant.etaMin ?? "—"} min</span>
              {!selectedRestaurant.isOpen && <span className="closed-label">Closed</span>}
            </div>
            <ErrorMessage text={error} />
            <div className="menu-list">
              {menuLoading ? <div className="loading-menu"><LoaderCircle className="spin" /> Loading menu…</div> : menu.map((dish) => (
                <article className="menu-item" key={dish.id}>
                  <div className="dish-heading">
                    <DietMark type={dish.vegType} />
                    <h3>{dish.name}</h3>
                    <span className="dish-id">{dish.id}</span>
                  </div>
                  <p className="dish-attributes">
                    {dish.jainFriendly && <span><Leaf size={12} /> Jain-friendly</span>}
                    <SpiceMeter level={dish.spiceLevel} />
                    <span><Clock3 size={12} /> {dish.prepMinutes} min</span>
                    <span className="dish-rating"><Star size={12} fill="currentColor" /> {dish.rating.toFixed(1)}</span>
                  </p>
                  {dish.allergens.length > 0 && <p className="allergen-list">Contains {dish.allergens.join(", ")}</p>}
                  <div className="dish-footer">
                    <strong>{rupees(dish.price)}</strong>
                    <button
                      className="add-button"
                      type="button"
                      disabled={!selectedRestaurant.isOpen || busyAction === dish.id}
                      onClick={() => void addDish(dish)}
                    >
                      {busyAction === dish.id ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />}
                      Add
                    </button>
                  </div>
                </article>
              ))}
              {!menuLoading && menu.length === 0 && <div className="empty-menu">No dishes fit the selected profile and preferences.</div>}
            </div>
            <button className="button button-primary full-width menu-cart-button" type="button" onClick={() => {
              setSelectedRestaurant(null);
              setCartOpen(true);
            }}>
              <ShoppingCart size={17} /> View cart {cart?.items.length ? `· ${rupees(cart.totalInr)}` : ""}
            </button>
          </aside>
        </div>
      )}

      {cartOpen && (
        <div className="drawer-layer">
          <button className="drawer-scrim" onClick={() => setCartOpen(false)} aria-label="Close cart" />
          <aside className="side-drawer cart-drawer" aria-label="Your cart">
            <header className="drawer-header">
              <div><span className="eyebrow muted-eyebrow">YOUR ORDER</span><strong>Your cart</strong></div>
              <button className="icon-button" type="button" onClick={() => setCartOpen(false)} aria-label="Close cart"><X size={19} /></button>
            </header>
            <ErrorMessage text={error} />
            {cart?.items.length ? (
              <>
                {cart.restaurant && <div className="cart-restaurant"><Utensils size={16} /> {cart.restaurant.name}</div>}
                <div className="cart-items">
                  {cart.items.map((item) => (
                    <article className="cart-line" key={item.cartItemId}>
                      <div className="cart-line-copy"><DietMark type={item.vegType} /><strong>{item.name}</strong><span>{rupees(item.unitPriceInr)} each</span></div>
                      <div className="quantity-stepper">
                        <button type="button" onClick={() => void changeQuantity(item, -1)} aria-label={`Remove one ${item.name}`}><Minus size={13} /></button>
                        <span>{item.qty}</span>
                        <button type="button" onClick={() => void changeQuantity(item, 1)} aria-label={`Add one ${item.name}`}><Plus size={13} /></button>
                      </div>
                      <strong className="line-price">{rupees(item.lineTotalInr)}</strong>
                    </article>
                  ))}
                </div>
                <button className="text-button clear-cart" type="button" onClick={() => void clearCartItems()}><Trash2 size={14} /> Clear cart</button>
                <div className="cart-total-box">
                  <div><span>Subtotal</span><strong>{rupees(cart.subtotalInr)}</strong></div>
                  <div><span>Delivery</span><strong>{rupees(cart.deliveryFeeInr)}</strong></div>
                  <div className="total-row"><span>Total</span><strong>{rupees(cart.totalInr)}</strong></div>
                </div>
                <button className="button button-primary full-width checkout-button" type="button" disabled={busyAction === "preview"} onClick={() => void createPreview()}>
                  {busyAction === "preview" ? <LoaderCircle className="spin" size={17} /> : null}
                  Review your order <ArrowRight size={16} />
                </button>
                <p className="cart-footnote"><ShieldCheck size={14} /> You’ll confirm before anything is placed.</p>
              </>
            ) : (
              <div className="empty-state cart-empty">
                <span>🛍️</span><h3>Your cart is waiting</h3><p>Find a meal that feels right and add it here.</p>
                <button className="button button-secondary" type="button" onClick={() => setCartOpen(false)}>Explore restaurants</button>
              </div>
            )}
          </aside>
        </div>
      )}

      {previewOpen && preview && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPreviewOpen(false);
        }}>
          <section className="modal preview-modal" role="dialog" aria-modal="true" aria-labelledby="preview-title">
            <button className="icon-button modal-close" type="button" onClick={() => setPreviewOpen(false)} aria-label="Close preview"><X size={19} /></button>
            <span className="eyebrow"><ShieldCheck size={14} /> FINAL REVIEW</span>
            <h2 id="preview-title">One last look</h2>
            <p className="muted">Your order isn’t placed until you confirm below.</p>
            <div className="locked-address"><MapPin size={17} /><div><span>Delivering to your saved address</span><strong>{preview.deliveryAddress}</strong></div><ShieldCheck size={16} /></div>
            <div className="preview-lines">
              {preview.items.map((item, index) => (
                <div key={`${item.dishId}-${index}`}><span>{item.qty} × {item.name}</span><strong>{rupees(item.lineTotalInr)}</strong></div>
              ))}
            </div>
            <div className="preview-totals">
              <div><span>Subtotal</span><strong>{rupees(preview.subtotalInr)}</strong></div>
              <div><span>Delivery</span><strong>{rupees(preview.deliveryFeeInr)}</strong></div>
              <div className="total-row"><span>Total</span><strong>{rupees(preview.totalInr)}</strong></div>
            </div>
            <div className="preview-eta"><Clock3 size={16} /> Estimated delivery <strong>{preview.etaMin} min</strong></div>
            {preview.exceedsUserBudget && (
              <div className="budget-warning"><Sparkles size={16} /> This is above your usual budget of {rupees(profile?.defaultBudget ?? 0)}. Your choice is always yours.</div>
            )}
            {preview.requiresHighValueConfirm && (
              <label className="high-value-confirm">
                <input type="checkbox" checked={highValueChecked} onChange={(event) => setHighValueChecked(event.target.checked)} />
                <span className="confirm-box"><Check size={13} /></span>
                <span>I reviewed the total of <strong>{rupees(preview.totalInr)}</strong> and explicitly confirm this high-value order.</span>
              </label>
            )}
            <div className="confirmation-reference"><span>Confirmation ID</span><code>{preview.confirmation_id}</code></div>
            <ErrorMessage text={error} />
            <button className="button button-primary full-width place-order-button" type="button" disabled={busyAction === "place" || (preview.requiresHighValueConfirm && !highValueChecked)} onClick={() => void placeCurrentOrder()}>
              {busyAction === "place" ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}
              {preview.requiresHighValueConfirm && !highValueChecked ? "Confirm the high-value total" : "Place my order"}
            </button>
            <p className="preview-expiry">This preview expires {new Date(preview.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>
          </section>
        </div>
      )}

      {ordersOpen && (
        <div className="drawer-layer">
          <button className="drawer-scrim" onClick={() => {
            setOrdersOpen(false);
            setSelectedOrder(null);
          }} aria-label="Close order history" />
          <aside className="side-drawer orders-drawer" aria-label="Order history">
            <header className="drawer-header">
              <div>
                {selectedOrder && <button className="text-button back-order" type="button" onClick={() => setSelectedOrder(null)}><ArrowLeft size={15} /> All orders</button>}
                <span className="eyebrow muted-eyebrow">YOUR TABLE</span>
                <strong>{selectedOrder ? "Order details" : "Order history"}</strong>
              </div>
              <button className="icon-button" type="button" onClick={() => {
                setOrdersOpen(false);
                setSelectedOrder(null);
              }} aria-label="Close orders"><X size={19} /></button>
            </header>
            <ErrorMessage text={error} />
            {selectedOrder ? (
              <OrderDetail order={selectedOrder} busy={busyAction === selectedOrder.id} onCancel={() => void cancelSelectedOrder(selectedOrder)} />
            ) : orders.length > 0 ? (
              <div className="order-list">
                {orders.map((order) => (
                  <button className="order-card" key={order.id} type="button" onClick={() => setSelectedOrder(order)}>
                    <span className="order-icon"><ShoppingBag size={18} /></span>
                    <span className="order-card-main"><strong>{order.restaurant.name}</strong><small>{new Date(order.placedAt).toLocaleDateString()} · {order.items.reduce((sum, item) => sum + item.qty, 0)} items</small></span>
                    <span className={`order-status status-${order.status.toLowerCase()}`}>{ORDER_LABELS[order.status] ?? order.status}</span>
                    <strong>{rupees(order.totalInr)}</strong>
                  </button>
                ))}
                <p className="poll-note"><LoaderCircle size={13} /> Status refreshes automatically every 15 seconds.</p>
              </div>
            ) : (
              <div className="empty-state orders-empty"><span>🧾</span><h3>No orders yet</h3><p>Your next favorite might be one tap away.</p><button className="button button-secondary" type="button" onClick={() => setOrdersOpen(false)}>Discover meals</button></div>
            )}
          </aside>
        </div>
      )}

      <ChatDrawer open={chatOpen} onOpen={() => setChatOpen(true)} onClose={() => setChatOpen(false)} />
      {authMode && (
        <AuthModal mode={authMode} user={profile} onClose={() => setAuthMode(null)} onSaved={onProfileSaved} />
      )}
    </main>
  );
}

function OrderDetail({
  order,
  busy,
  onCancel,
}: {
  order: Order;
  busy: boolean;
  onCancel: () => void;
}) {
  const currentStep = ORDER_STEPS.indexOf(order.status);
  const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(order.status);
  return (
    <div className="order-detail">
      <div className="order-detail-title">
        <span className="order-icon"><ShoppingBag size={18} /></span>
        <div><strong>{order.restaurant.name}</strong><small>Order #{order.id.slice(0, 8).toUpperCase()}</small></div>
        <span className={`order-status status-${order.status.toLowerCase()}`}>{ORDER_LABELS[order.status] ?? order.status}</span>
      </div>
      {order.status === "CANCELLED" ? (
        <div className="cancelled-banner"><X size={16} /> This order was cancelled.</div>
      ) : (
        <div className="lifecycle">
          {ORDER_STEPS.map((step, index) => (
            <div className={`lifecycle-step ${index <= currentStep ? "complete" : ""} ${index === currentStep ? "current" : ""}`} key={step}>
              <span className="lifecycle-dot">{index < currentStep ? <Check size={11} /> : index + 1}</span>
              <span>{ORDER_LABELS[step]}</span>
            </div>
          ))}
        </div>
      )}
      <div className="order-detail-items">
        {order.items.map((item, index) => (
          <div key={`${item.dishNameSnapshot}-${index}`}><span>{item.qty} × {item.dishNameSnapshot}</span><strong>{rupees(item.qty * item.unitPriceInr)}</strong></div>
        ))}
      </div>
      <div className="preview-totals">
        <div><span>Subtotal</span><strong>{rupees(order.subtotalInr)}</strong></div>
        <div><span>Delivery</span><strong>{rupees(order.deliveryFeeInr)}</strong></div>
        <div className="total-row"><span>Total paid</span><strong>{rupees(order.totalInr)}</strong></div>
      </div>
      <p className="poll-note"><LoaderCircle size={13} /> Order status is calculated from its placement time.</p>
      {canCancel && <button className="button button-quiet cancel-order" type="button" disabled={busy} onClick={onCancel}>{busy ? <LoaderCircle className="spin" size={15} /> : <X size={15} />} Cancel order</button>}
    </div>
  );
}
