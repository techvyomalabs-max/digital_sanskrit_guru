import { createContext, useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { useToast } from "../hooks/useToast";
import { useAuth } from "../hooks/useAuth";
import { isDigitalItem } from "../utils/deliveryPricing";
import { resolveInitialWishlist } from "../utils/wishlistOwnership";
import { isKindleProduct } from "../utils/kindle";
import { isOptionsParent } from "../utils/productOptions";
import { clampCartQuantity } from "../utils/orderQuantity";
import {
  GUEST_CART_SYNC_KEY,
  claimGuestItems,
  newlyClaimedIds,
  runExclusive,
  syncClaimedItems
} from "../utils/guestCartSync";

const CartContext = createContext();
const GUEST_CART_STORAGE_KEY = "guestCartItems";
const SAVED_FOR_LATER_STORAGE_KEY = "savedForLaterItems";

const isBulkItem = (item) => String(item?.productType || item?.product?.productType || "single").toLowerCase() === "bulk";

// Holds every cart line to the per-order limits (5 retail, 1 digital), including
// carts saved before the limit existed, so the cart never shows a quantity the
// order won't be charged for
const limitCartQuantity = (item, quantity = item?.quantity) =>
  clampCartQuantity(quantity, { isDigital: isDigitalItem(item), isBulk: isBulkItem(item) });

const withQuantityLimits = (items) =>
  (Array.isArray(items) ? items : []).map((item) => {
    const quantity = limitCartQuantity(item);
    return quantity === item?.quantity ? item : { ...item, quantity };
  });

const normalizeGuestCartItems = (items) =>
  (Array.isArray(items) ? items : [])
    .map((item) => {
      const id = String(item?.id || item?._id || "").trim();
      if (!id) return null;
      return {
        id,
        _id: id,
        name: String(item?.name || "").trim(),
        price: Number(item?.price || 0),
        internationalPrice:
          item?.internationalPrice === null || item?.internationalPrice === undefined || item?.internationalPrice === ""
            ? null
            : Number(item?.internationalPrice || 0),
        internationalCountryPrices: Array.isArray(item?.internationalCountryPrices)
          ? item.internationalCountryPrices
              .map((entry) => ({
                country: String(entry?.country || "").trim(),
                price: Number(entry?.price || 0)
              }))
              .filter((entry) => entry.country && !Number.isNaN(entry.price))
          : [],
        marketPrices: Array.isArray(item?.marketPrices)
          ? item.marketPrices
              .map((entry) => ({
                market: String(entry?.market || "").trim(),
                regularPrice: Number(entry?.regularPrice || 0),
                salePrice:
                  entry?.salePrice === null || entry?.salePrice === undefined
                    ? null
                    : Number(entry?.salePrice || 0),
                startDate: entry?.startDate || null,
                endDate: entry?.endDate || null
              }))
              .filter((entry) => entry.market && !Number.isNaN(entry.regularPrice))
          : [],
        image: String(item?.image || "").trim(),
        description: String(item?.description || "").trim(),
        category: String(item?.category || "General").trim() || "General",
        stock: Number(item?.stock || 0),
        quantity: Math.max(1, Number(item?.quantity || 1)),
        festiveOffer: Boolean(item?.festiveOffer),
        festiveDiscountPercent: Number(item?.festiveDiscountPercent || 0),
        discountType: String(item?.discountType || "").trim(),
        hsnSac: String(item?.hsnSac || "").trim(),
        format: String(item?.format || "").trim(),
        isDigital: Boolean(item?.isDigital),
        digitalType: String(item?.digitalType || "").trim(),
        kindleLink: String(item?.kindleLink || "").trim(),
        digitalDelivery: String(item?.digitalDelivery || "onsite"),
        externalAccessManual: Boolean(item?.externalAccessManual)
      };
    })
    .filter(Boolean);

const readGuestCart = () => {
  if (typeof window === "undefined") return [];
  try {
    return withQuantityLimits(normalizeGuestCartItems(JSON.parse(window.localStorage.getItem(GUEST_CART_STORAGE_KEY) || "[]")));
  } catch {
    return [];
  }
};

const writeGuestCart = (items) => {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify(normalizeGuestCartItems(items)));
};

const readSavedForLater = () => {
  if (typeof window === "undefined") return [];
  try {
    return normalizeGuestCartItems(JSON.parse(window.localStorage.getItem(SAVED_FOR_LATER_STORAGE_KEY) || "[]"));
  } catch {
    return [];
  }
};

const writeSavedForLater = (items) => {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    SAVED_FOR_LATER_STORAGE_KEY,
    JSON.stringify(normalizeGuestCartItems(items))
  );
};

const upsertSavedItem = (items, nextItem) => {
  const nextId = String(nextItem?.id || nextItem?._id || "").trim();
  if (!nextId) return items;
  const existingIndex = items.findIndex((item) => String(item?.id || item?._id || "").trim() === nextId);
  if (existingIndex >= 0) {
    return items.map((item, index) =>
      index === existingIndex
        ? { ...item, quantity: Math.max(1, Number(nextItem?.quantity || item.quantity || 1)) }
        : item
    );
  }
  return [...items, { ...nextItem, id: nextId, _id: nextId }];
};

export function CartProvider({ children }) {
  const { showToast } = useToast();
  const { token, user } = useAuth();
  const userId = String(user?._id || "");
  const [cartItems, setCartItems] = useState(() => readGuestCart());
  const [savedForLaterItems, setSavedForLaterItems] = useState(() => {
    const storedList = readSavedForLater();
    let owner = null;
    try {
      owner = typeof window !== "undefined" ? window.localStorage.getItem("savedForLaterOwner") : null;
    } catch {
      owner = null;
    }

    const { list, shouldClearStorage } = resolveInitialWishlist({
      hasToken: Boolean(token),
      currentUserId: user && user._id,
      owner,
      storedList
    });

    if (shouldClearStorage) {
      try {
        if (typeof window !== "undefined") {
          window.localStorage.setItem("savedForLaterItems", "[]");
          window.localStorage.setItem("savedForLaterOwner", "guest");
        }
      } catch {
        /* ignore storage error */
      }
    }

    return list;
  });
  const [isLoadingCart, setIsLoadingCart] = useState(() => Boolean(token));
  const [addedItem, setAddedItem] = useState(null);
  // Everything added in the last add (several formats at once show together in the pop-up)
  const [addedItems, setAddedItems] = useState([]);
  // Other formats of the same title the pop-up can offer ("Also get")
  const [popupSuggestions, setPopupSuggestions] = useState([]);
  const [isPopupOpen, setIsPopupOpen] = useState(false);
  const pendingDeletions = useRef(new Set());

  const getCartHeaders = () => ({
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  const loadCart = useCallback(async () => {
    if (!token) {
      setCartItems(readGuestCart());
      setIsLoadingCart(false);
      return;
    }

    setIsLoadingCart(true);
    try {
      const res = await axios.get("/api/cart", getCartHeaders());
      setCartItems(withQuantityLimits(res.data?.items));
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      if (status === 401) {
        showToast("Session expired. Please login again.", "error");
      }
      setCartItems([]);
    } finally {
      setIsLoadingCart(false);
    }
  }, [token, showToast]);

  useEffect(() => {
    loadCart();
  }, [loadCart]);

  // Before the sign-out effect below: on sign-out cartItems is still the account's cart, and
  // that effect must have the last word, or the next login would add the account cart again
  useEffect(() => {
    if (token) return;
    writeGuestCart(cartItems);
  }, [cartItems, token]);

  // Another tab signed in and took items out of the guest cart: drop them here too, so this
  // tab doesn't write them back
  useEffect(() => {
    if (token) return undefined;
    const onStorage = (event) => {
      if (event.key !== GUEST_CART_SYNC_KEY) return;
      const claimedIds = newlyClaimedIds(event.oldValue, event.newValue);
      if (claimedIds.size === 0) return;
      setCartItems((current) => current.filter((item) => !claimedIds.has(String(item?.id || item?._id || ""))));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [token]);

  const prevTokenRef = useRef(token);

  useEffect(() => {
    if (prevTokenRef.current && !token) {
      setCartItems([]);
      setSavedForLaterItems([]);
      writeGuestCart([]);
      writeSavedForLater([]);
      try {
        window.localStorage.removeItem(GUEST_CART_SYNC_KEY);
        window.localStorage.setItem("savedForLaterOwner", "guest");
      } catch {
        /* ignore storage error */
      }
    }
    prevTokenRef.current = token;
  }, [token]);

  useEffect(() => {
    if (token && user && user._id) {
      try {
        window.localStorage.setItem("savedForLaterOwner", String(user._id));
      } catch {
        /* ignore storage error */
      }
    } else if (!token) {
      try {
        if (window.localStorage.getItem("savedForLaterOwner") === null) {
          window.localStorage.setItem("savedForLaterOwner", "guest");
        }
      } catch {
        /* ignore storage error */
      }
    }
  }, [token, user]);

  useEffect(() => {
    writeSavedForLater(savedForLaterItems);
  }, [savedForLaterItems]);

  useEffect(() => {
    if (!token) return;

    let active = true;

    const syncGuestCartToServer = async () => {
      // A newer run (or a sign-out) replaced this one while it waited for its turn
      if (!active) return;

      let result = { added: 0, waiting: [] };
      try {
        const claimed = claimGuestItems({
          storage: window.localStorage,
          guestItems: readGuestCart(),
          clearGuestCart: () => writeGuestCart([]),
          owner: userId
        });
        if (claimed.length > 0) {
          const request = (method, url, data) =>
            axios({ method, url, data, ...getCartHeaders() }).then((res) =>
              Array.isArray(res.data?.items) ? res.data.items : []
            );
          result = await syncClaimedItems({
            storage: window.localStorage,
            api: {
              getCart: () => request("get", "/api/cart"),
              add: (productId, qty) => request("post", "/api/cart", { productId, qty }),
              setQuantity: (productId, qty) => request("put", `/api/cart/${productId}`, { qty })
            },
            limitQuantity: limitCartQuantity,
            isActive: () => active,
            onRejected: (item, message) =>
              showToast(
                `${item.name || "An item"} could not be added to your cart${message ? `: ${message}` : "."}`,
                "error",
                6000
              )
          });
        }
      } catch (err) {
        // Browser storage is full or blocked: nothing was sent, the guest cart is as it was
        console.error("Could not restore the guest cart:", err);
      }

      if (!active) return;
      await loadCart();
      if (!active) return;
      if (result.added > 0) showToast("Your saved cart items were restored after login.");
      if (result.waiting.length > 0) {
        const names = result.waiting.map((item) => item.name || "An item").join(", ");
        showToast(`Not added to your cart yet: ${names}. We will try again when you reload the page.`, "error", 6000);
      }
    };

    runExclusive(syncGuestCartToServer);

    return () => {
      active = false;
    };
  }, [token, userId, loadCart, showToast]);

  // Shows the pop-up for what was just added. formatLabel: the format's name to show with it.
  const openAddedPopup = (entries, suggestions) => {
    const list = (Array.isArray(entries) ? entries : []).filter(Boolean);
    if (list.length === 0) return;
    setAddedItem(list[0]);
    setAddedItems(list);
    if (suggestions !== undefined) setPopupSuggestions(Array.isArray(suggestions) ? suggestions : []);
    setIsPopupOpen(true);
  };

  /**
   * options.silent: add without the pop-up and toast (addManyToCart shows one pop-up for all).
   * options.formatLabel: the format's name for the pop-up (e.g. "Audio Device").
   * options.suggestions: other formats the pop-up offers under "Also get".
   * Returns the added entry (truthy) or false.
   */
  const addToCart = async (product, qty = 1, options = {}) => {
    const silent = options?.silent === true;
    if (isOptionsParent(product)) {
      if (!silent) showToast("Please choose a format first.", "error");
      return false;
    }
    if (isKindleProduct(product)) {
      showToast("Kindle editions are sold on Amazon.", "error");
      return false;
    }

    const productId = String(product?.id || product?._id || "");
    const isBulk = String(product?.productType || "single").toLowerCase() === "bulk";
    const isDigital = isDigitalItem(product);
    const nextQty = isDigital ? 1 : Math.max(1, Number(qty) || 1);
    if (!productId) return false;

    if (!token) {
      setCartItems((current) => {
        const existingIndex = current.findIndex((item) => String(item?.id || item?._id || "") === productId);
        if (existingIndex >= 0) {
          return current.map((item, index) => {
            if (index === existingIndex) {
              return { ...item, quantity: limitCartQuantity(item, Number(item.quantity || 1) + nextQty) };
            }
            return item;
          });
        }

        return [
          ...current,
          {
            id: productId,
            _id: productId,
            name: String(product?.name || "").trim(),
            productType: String(product?.productType || "single").trim(),
            digitalDelivery: String(product?.digitalDelivery || "onsite"),
            externalAccessManual: Boolean(product?.externalAccessManual),
            price: Number(product?.price || 0),
            isDigital: Boolean(product?.isDigital || isDigital),
            internationalPrice:
              product?.internationalPrice === null || product?.internationalPrice === undefined
                ? null
                : Number(product?.internationalPrice || 0),
            internationalCountryPrices: Array.isArray(product?.internationalCountryPrices)
              ? product.internationalCountryPrices
                  .map((entry) => ({
                    country: String(entry?.country || "").trim(),
                    price: Number(entry?.price || 0)
                  }))
                  .filter((entry) => entry.country && !Number.isNaN(entry.price))
              : [],
            marketPrices: Array.isArray(product?.marketPrices)
              ? product.marketPrices
                  .map((entry) => ({
                    market: String(entry?.market || "").trim(),
                    regularPrice: Number(entry?.regularPrice || 0),
                    salePrice:
                      entry?.salePrice === null || entry?.salePrice === undefined
                        ? null
                        : Number(entry?.salePrice || 0),
                    startDate: entry?.startDate || null,
                    endDate: entry?.endDate || null
                  }))
                  .filter((entry) => entry.market && !Number.isNaN(entry.regularPrice))
              : [],
            image: String(product?.image || "").trim(),
            description: String(product?.description || "").trim(),
            category: String(product?.category || "General").trim() || "General",
            stock: Number(product?.stock || 0),
            quantity: clampCartQuantity(nextQty, { isDigital, isBulk }),
            festiveOffer: Boolean(product?.festiveOffer),
            festiveDiscountPercent: Number(product?.festiveDiscountPercent || 0),
            discountType: String(product?.discountType || "").trim(),
            hsnSac: String(product?.hsnSac || "").trim(),
            format: String(product?.format || "").trim()
          }
        ];
      });
      const entry = {
        ...product,
        id: productId,
        _id: productId,
        name: String(product?.name || "").trim(),
        price: Number(product?.price || 0),
        image: String(product?.image || "").trim(),
        quantity: clampCartQuantity(nextQty, { isDigital, isBulk }),
        digitalDelivery: String(product?.digitalDelivery || "onsite"),
        externalAccessManual: Boolean(product?.externalAccessManual),
        formatLabel: String(options?.formatLabel || "")
      };
      if (!silent) {
        openAddedPopup([entry], options?.suggestions ?? []);
        showToast(isDigital ? "Digital item added to cart (Max quantity: 1)" : "Added to cart");
      }
      return entry;
    }

    try {
      const res = await axios.post(
        "/api/cart",
        { productId, qty: nextQty },
        getCartHeaders()
      );

      setCartItems(withQuantityLimits(res.data?.items));
      const entry = {
        ...product,
        id: productId,
        _id: productId,
        name: String(product?.name || "").trim(),
        price: Number(product?.price || 0),
        image: String(product?.image || "").trim(),
        quantity: nextQty,
        formatLabel: String(options?.formatLabel || "")
      };
      if (!silent) {
        openAddedPopup([entry], options?.suggestions ?? []);
        showToast(isDigital ? "Digital item added to cart (Max quantity: 1)" : "Added to cart");
      }
      return entry;
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      const message =
        err?.response?.data?.message ||
        (status === 401 ? "Session expired. Please login again." : "Could not add to cart.");
      showToast(message, "error");
      return false;
    }
  };

  /**
   * Adds several products (e.g. formats of one title) one after another and shows one pop-up.
   * items: [{ product, qty, formatLabel }]. options.suggestions: what the pop-up offers next;
   * options.appendToPopup: add to the pop-up already open (its "Also get" list) instead of
   * replacing it. Returns how many were added.
   */
  const addManyToCart = async (items, options = {}) => {
    const added = [];
    for (const item of Array.isArray(items) ? items : []) {
      // One at a time: the signed-in cart is saved on the server after each
      const entry = await addToCart(item?.product, item?.qty ?? 1, { silent: true, formatLabel: item?.formatLabel });
      if (entry) added.push(entry);
    }
    if (added.length > 0 && options?.silentPopup !== true) {
      const addedIds = new Set(added.map((entry) => String(entry._id)));
      if (options?.appendToPopup === true && isPopupOpen) {
        setAddedItems((current) => [...current, ...added]);
        setPopupSuggestions((current) => current.filter((s) => !addedIds.has(String(s?.product?._id || ""))));
      } else {
        openAddedPopup(
          added,
          (options?.suggestions || []).filter((s) => !addedIds.has(String(s?.product?._id || "")))
        );
      }
      showToast(added.length === 1 ? "Added to cart" : `${added.length} formats added to cart`);
    }
    return added.length;
  };

  const removeFromCart = async (id) => {
    const targetId = String(id || "");
    if (!targetId) return false;

    if (pendingDeletions.current.has(targetId)) {
      return true;
    }
    pendingDeletions.current.add(targetId);

    // Optimistically update UI
    setCartItems((current) => current.filter((item) => String(item?.id || item?._id || "") !== targetId));

    if (!token) {
      pendingDeletions.current.delete(targetId);
      return true;
    }

    try {
      const res = await axios.delete(`/api/cart/${targetId}`, getCartHeaders());
      if (res.data?.items) {
        setCartItems(withQuantityLimits(res.data.items));
      }
      return true;
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      const message =
        err?.response?.data?.message ||
        (status === 401 ? "Session expired. Please login again." : "Could not remove item.");
      await loadCart();
      showToast(message, "error");
      return false;
    } finally {
      pendingDeletions.current.delete(targetId);
    }
  };

  const updateQty = async (id, qty) => {
    const targetId = String(id || "");
    const existingItem = cartItems.find((item) => String(item?.id || item?._id || "") === targetId);
    const nextQty = existingItem ? limitCartQuantity(existingItem, qty) : Math.max(1, Math.floor(Number(qty) || 1));

    if (!token) {
      setCartItems((current) =>
        current.map((item) => {
          if (String(item?.id || item?._id || "") === targetId) {
            return { ...item, quantity: limitCartQuantity(item, nextQty) };
          }
          return item;
        })
      );
      return true;
    }

    try {
      if (!targetId) return false;
      const res = await axios.put(
        `/api/cart/${targetId}`,
        { qty: nextQty },
        getCartHeaders()
      );
      setCartItems(withQuantityLimits(res.data?.items));
      return true;
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      const message =
        err?.response?.data?.message ||
        (status === 401 ? "Session expired. Please login again." : "Could not update quantity.");
      showToast(message, "error");
      return false;
    }
  };

  const clearCart = async () => {
    if (!token) {
      setCartItems([]);
      writeGuestCart([]);
      return true;
    }

    try {
      await axios.delete("/api/cart", getCartHeaders());
      setCartItems([]);
      return true;
    } catch (err) {
      const status = Number(err?.response?.status || 0);
      const message =
        err?.response?.data?.message ||
        (status === 401 ? "Session expired. Please login again." : "Could not clear cart.");
      showToast(message, "error");
      return false;
    }
  };

  const saveForLater = async (item) => {
    const targetId = String(item?.id || item?._id || "").trim();
    if (!targetId) return false;

    const removed = await removeFromCart(targetId);
    if (!removed) return false;

    setSavedForLaterItems((current) => upsertSavedItem(current, item));
    showToast("Saved for later");
    return true;
  };

  const moveToCartFromSaved = async (item) => {
    const targetId = String(item?.id || item?._id || "").trim();
    if (!targetId) return false;

    const added = await addToCart(item, Math.max(1, Number(item?.quantity || 1)));
    if (!added) return false;

    setSavedForLaterItems((current) =>
      current.filter((savedItem) => String(savedItem?.id || savedItem?._id || "").trim() !== targetId)
    );
    showToast("Moved to cart");
    return true;
  };

  const removeSavedForLater = (id) => {
    const targetId = String(id || "").trim();
    if (!targetId) return;
    setSavedForLaterItems((current) =>
      current.filter((item) => String(item?.id || item?._id || "").trim() !== targetId)
    );
    showToast("Removed from saved items");
  };

  const totalPrice = cartItems.reduce(
    (total, item) => total + Number(item.price || 0) * Number(item.quantity || 1),
    0
  );

  return (
    <CartContext.Provider
      value={{
        cartItems,
        savedForLaterItems,
        isLoadingCart,
        addToCart,
        addManyToCart,
        removeFromCart,
        updateQty,
        clearCart,
        saveForLater,
        moveToCartFromSaved,
        removeSavedForLater,
        totalPrice,
        loadCart,
        addedItem,
        setAddedItem,
        addedItems,
        popupSuggestions,
        isPopupOpen,
        setIsPopupOpen
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export { CartContext };

