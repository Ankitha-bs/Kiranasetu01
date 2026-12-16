import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShoppingBasket,
  Sparkles,
  Store,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { Product } from '../data/products';
import { StoreId, StoreInfo } from '../data/stores';
import {
  CartItem,
  Language,
  ShopInventoryRecord,
  ShopOwnershipDoc,
  UserLocation,
} from '../types';
import {
  LiveShopBasketRevalidation,
  revalidateShopBasketLive,
} from '../services/kiranaDb';
import { searchProductsByIdentity } from '../utils/productSearch';
import {
  buildAllShopsCatalog,
  evaluateSmartBasketFulfillment,
  SingleShopFulfillmentCandidate,
  SingleShopItemStatus,
} from '../utils/smartBasketMatcher';
import { formatBaseQty, formatPricePerUnit } from '../utils/unitMath';
import { ProductImage } from './ProductImage';

type ModalStep = 'browse' | 'matches' | 'confirm';

interface SmartBasketFulfillmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  activeStore: StoreInfo;
  cartStoreId: StoreId;
  originalCart: CartItem[];
  tempMissingItems: CartItem[];
  onChangeTempMissingItems: React.Dispatch<React.SetStateAction<CartItem[]>>;
  onUpdateOriginalCartQty: (productId: string, deltaBaseQty: number) => void;
  registeredStores: StoreInfo[];
  allShopsInventory: Record<StoreId, Record<string, ShopInventoryRecord>>;
  shopOwnerships: Partial<Record<StoreId, ShopOwnershipDoc>>;
  storeDistances: Record<StoreId, number>;
  storeDeliveryRadii: Record<StoreId, number>;
  userLocation: UserLocation | null;
  initialStep?: ModalStep;
  initialSearchQuery?: string;
  onConfirmTransferBasket: (params: {
    targetStoreId: StoreId;
    combinedItems: CartItem[];
    revalidation: LiveShopBasketRevalidation;
  }) => void;
  onProceedWithAvailableItems?: (params: {
    storeId: StoreId;
    availableItems: CartItem[];
    excludedItems: SingleShopItemStatus[];
    nearbySuggestionsByProductId: Record<
      string,
      { store: StoreInfo; distanceKm: number; lineTotal: number; isOpen: boolean } | null
    >;
  }) => void;
  onCancelOrder?: () => void;
}

export const SmartBasketFulfillmentModal: React.FC<
  SmartBasketFulfillmentModalProps
> = ({
  isOpen,
  onClose,
  lang,
  activeStore,
  cartStoreId,
  originalCart,
  tempMissingItems,
  onChangeTempMissingItems,
  onUpdateOriginalCartQty,
  registeredStores,
  allShopsInventory,
  shopOwnerships,
  storeDistances,
  storeDeliveryRadii,
  userLocation,
  initialStep = 'browse',
  initialSearchQuery = '',
  onConfirmTransferBasket,
  onProceedWithAvailableItems,
  onCancelOrder,
}) => {
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [showAddPicker, setShowAddPicker] = useState(
    initialStep === 'browse' && Boolean(initialSearchQuery)
  );
  const [showReviewAllList, setShowReviewAllList] = useState(false);
  const [liveNow, setLiveNow] = useState<Date>(() => new Date());
  const [switchingStoreId, setSwitchingStoreId] = useState<StoreId | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLiveNow(new Date());
    const timer = setInterval(() => setLiveNow(new Date()), 20000);
    return () => clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery(initialSearchQuery || '');
    setShowAddPicker(
      Boolean(initialSearchQuery) ||
        (initialStep === 'browse' &&
          originalCart.filter((i) => i.quantity > 0).length === 0 &&
          tempMissingItems.filter((i) => i.quantity > 0).length === 0)
    );
    setShowReviewAllList(false);
    setSwitchingStoreId(null);
    setSwitchError(null);
  }, [isOpen, initialStep, initialSearchQuery, originalCart, tempMissingItems]);

  const crossShopCatalog = useMemo(
    () =>
      buildAllShopsCatalog({
        registeredStores,
        allShopsInventory,
        shopOwnerships,
        storeDistances,
        activeStoreId: activeStore.id,
        lang,
        now: liveNow,
      }),
    [
      registeredStores,
      allShopsInventory,
      shopOwnerships,
      storeDistances,
      activeStore.id,
      lang,
      liveNow,
    ]
  );

  const evaluation = useMemo(
    () =>
      evaluateSmartBasketFulfillment({
        originalCart,
        missingItems: tempMissingItems,
        registeredStores,
        allShopsInventory,
        shopOwnerships,
        storeDistances,
        storeDeliveryRadii,
        userLocation,
        currentCartStoreId: cartStoreId,
        crossShopProductMap: crossShopCatalog.productMap,
        lang,
        now: liveNow,
      }),
    [
      originalCart,
      tempMissingItems,
      registeredStores,
      allShopsInventory,
      shopOwnerships,
      storeDistances,
      storeDeliveryRadii,
      userLocation,
      cartStoreId,
      crossShopCatalog.productMap,
      lang,
      liveNow,
    ]
  );

  const filteredCatalogItems = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return crossShopCatalog.items
        .filter((i) => !i.inStockAtActiveShop)
        .slice(0, 12);
    }
    const matched = searchProductsByIdentity(
      crossShopCatalog.items.map((i) => i.product),
      q
    );
    const rank = new Map<string, number>();
    matched.forEach((p, idx) => rank.set(p.id, idx));
    return crossShopCatalog.items
      .filter((i) => rank.has(i.product.id))
      .sort(
        (a, b) =>
          (rank.get(a.product.id) ?? 9999) - (rank.get(b.product.id) ?? 9999)
      )
      .slice(0, 18);
  }, [crossShopCatalog.items, searchQuery]);

  const selectedShopCandidate = useMemo(() => {
    const targetId =
      originalCart.some((i) => i.quantity > 0) ? cartStoreId : activeStore.id;
    return (
      evaluation.allRankedShops.find((c) => c.store.id === targetId) ??
      evaluation.allRankedShops[0] ??
      null
    );
  }, [evaluation.allRankedShops, originalCart, cartStoreId, activeStore.id]);

  const alternativeShopCandidates = useMemo(() => {
    if (!selectedShopCandidate) return evaluation.allRankedShops;
    return evaluation.allRankedShops.filter(
      (c) => c.store.id !== selectedShopCandidate.store.id
    );
  }, [evaluation.allRankedShops, selectedShopCandidate]);

  const getOriginalQty = (productId: string) =>
    originalCart.find((i) => i.productId === productId)?.quantity ?? 0;

  const getTempQty = (productId: string) =>
    tempMissingItems.find((i) => i.productId === productId)?.quantity ?? 0;

  const handleAddMissingProduct = (product: Product, minQty: number) => {
    setSwitchError(null);
    onChangeTempMissingItems((prev) => {
      if (prev.some((i) => i.productId === product.id)) return prev;
      return [...prev, { productId: product.id, quantity: minQty }];
    });
  };

  const handleStepRequiredQty = (
    productId: string,
    deltaBaseQty: number,
    minOrderQty: number
  ) => {
    setSwitchError(null);
    const origQty = getOriginalQty(productId);
    const tempQty = getTempQty(productId);

    if (tempQty > 0) {
      onChangeTempMissingItems((prev) =>
        prev
          .map((item) => {
            if (item.productId !== productId) return item;
            const nextQty = item.quantity + deltaBaseQty;
            if (deltaBaseQty < 0 && nextQty < minOrderQty && origQty === 0) {
              return { ...item, quantity: 0 };
            }
            return { ...item, quantity: Math.max(0, nextQty) };
          })
          .filter((item) => item.quantity > 0)
      );
      return;
    }

    if (origQty > 0) {
      onUpdateOriginalCartQty(productId, deltaBaseQty);
    }
  };

  const handleRemoveRequiredItem = (productId: string) => {
    setSwitchError(null);
    onChangeTempMissingItems((prev) =>
      prev.filter((i) => i.productId !== productId)
    );
    const origQty = getOriginalQty(productId);
    if (origQty > 0) {
      onUpdateOriginalCartQty(productId, -origQty);
    }
  };

  const nearbySuggestionByProductId = useMemo(() => {
    const map: Record<
      string,
      { store: StoreInfo; distanceKm: number; lineTotal: number; isOpen: boolean } | null
    > = {};
    if (!selectedShopCandidate) return map;

    for (const statusItem of selectedShopCandidate.itemStatuses) {
      if (statusItem.isSufficient) {
        map[statusItem.productId] = null;
        continue;
      }
      const matches: Array<{
        store: StoreInfo;
        distanceKm: number;
        lineTotal: number;
        isOpen: boolean;
      }> = [];
      for (const alt of alternativeShopCandidates) {
        const altItem = alt.itemStatuses.find(
          (s) => s.productId === statusItem.productId && s.isSufficient
        );
        if (altItem) {
          matches.push({
            store: alt.store,
            distanceKm: alt.distanceKm,
            lineTotal: altItem.lineTotal,
            isOpen: alt.liveStatus.isOpen,
          });
        }
      }
      matches.sort((a, b) => {
        if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
        if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
        return a.lineTotal - b.lineTotal;
      });
      map[statusItem.productId] = matches[0] ?? null;
    }
    return map;
  }, [selectedShopCandidate, alternativeShopCandidates]);

  const handleProceedWithAvailableAtSelected = () => {
    if (!selectedShopCandidate) return;
    const availableStatuses = selectedShopCandidate.itemStatuses.filter(
      (s) => s.isSufficient
    );
    const unavailableStatuses = selectedShopCandidate.itemStatuses.filter(
      (s) => !s.isSufficient
    );
    if (availableStatuses.length === 0) return;

    const availableItems: CartItem[] = availableStatuses.map((s) => ({
      productId: s.productId,
      quantity: s.requestedQty,
    }));

    if (onProceedWithAvailableItems) {
      onProceedWithAvailableItems({
        storeId: selectedShopCandidate.store.id,
        availableItems,
        excludedItems: unavailableStatuses,
        nearbySuggestionsByProductId: nearbySuggestionByProductId,
      });
      return;
    }

    const unavailableIds = new Set(unavailableStatuses.map((s) => s.productId));
    onChangeTempMissingItems((prev) =>
      prev.filter((i) => !unavailableIds.has(i.productId))
    );
    for (const item of originalCart) {
      if (unavailableIds.has(item.productId)) {
        onUpdateOriginalCartQty(item.productId, -item.quantity);
      }
    }
  };

  const handleTransferToSingleShop = async (
    candidate: SingleShopFulfillmentCandidate
  ) => {
    if (evaluation.combinedBasket.length === 0) return;
    setSwitchingStoreId(candidate.store.id);
    setSwitchError(null);

    try {
      const revalidation = await revalidateShopBasketLive(
        candidate.store.id,
        evaluation.combinedBasket,
        crossShopCatalog.productMap
      );
      if (!revalidation.allAvailable) {
        const shortList = revalidation.shortageLines
          .map(
            (s) =>
              `${s.nameEn} (need ${s.quantityLabel}, available ${s.availableLabel})`
          )
          .join(', ');
        setSwitchError(
          lang === 'kn'
            ? `${candidate.store.nameKn} ನಲ್ಲಿ ಸ್ಟಾಕ್ ಬದಲಾಗಿದೆ: ${shortList}`
            : `Live stock changed at ${candidate.store.nameEn}: ${shortList}`
        );
        return;
      }

      onConfirmTransferBasket({
        targetStoreId: candidate.store.id,
        combinedItems: evaluation.combinedBasket,
        revalidation,
      });
    } catch (err) {
      setSwitchError(
        err instanceof Error
          ? err.message
          : 'Could not verify live stock with this shop. Please try again.'
      );
    } finally {
      setSwitchingStoreId(null);
    }
  };

  if (!isOpen) return null;

  const getFulfilmentStatusBadge = (
    candidate: SingleShopFulfillmentCandidate
  ) => {
    if (!candidate.liveStatus.isOpen) {
      return {
        label: lang === 'kn' ? 'ಅಂಗಡಿ ಮುಚ್ಚಿದೆ' : 'Shop Closed',
        className: 'bg-[#FDF0EB] text-[#A23B1D] border-[#F2D4C8]',
        icon: Clock,
      };
    }
    if (candidate.isComplete) {
      return {
        label:
          lang === 'kn'
            ? 'ಎಲ್ಲಾ ವಸ್ತುಗಳು ಸಿದ್ಧ'
            : 'All Items Available',
        className: 'bg-[#EAF5EE] text-[#1D5A3C] border-[#BBDAC6]',
        icon: CheckCircle2,
      };
    }
    const missingCount =
      candidate.totalItemCount - candidate.availableItemCount;
    return {
      label:
        lang === 'kn'
          ? `${missingCount} ವಸ್ತು ಲಭ್ಯವಿಲ್ಲ`
          : `${candidate.availableItemCount}/${candidate.totalItemCount} Available (${missingCount} Unavailable)`,
      className: 'bg-[#FEF5E2] text-[#8E5B0C] border-[#EED9B7]',
      icon: AlertTriangle,
    };
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F241F]/45 p-2.5 sm:p-5 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Smart Single-Store Basket Fulfillment"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#ECE7DC] bg-[#FCFBF7] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Single-Page Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#ECE7DC] bg-[#F8F5EE] px-4 py-3.5 sm:px-6">
          <div className="flex items-start gap-3 min-w-0">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#236B48]/20 bg-[#EAF5EE] text-[#236B48]">
              <Sparkles className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[#1F241F] sm:text-lg">
                {lang === 'kn'
                  ? 'ಒಂದೇ ಅಂಗಡಿ ಸ್ಮಾರ್ಟ್ ಬುಟ್ಟಿ ಪೂರೈಕೆ'
                  : 'Smart Single-Store Basket Fulfillment'}
              </h2>
              <p className="mt-0.5 text-xs text-[#5F645E]">
                {lang === 'kn'
                  ? 'ನಿಮ್ಮ ಸಂಪೂರ್ಣ ಬುಟ್ಟಿಯನ್ನು ಒಂದೇ ಅಂಗಡಿಯಿಂದ ಪೂರೈಸಲಾಗುತ್ತದೆ — ಆರ್ಡರ್‌ಗಳನ್ನು ವಿಭಜಿಸುವುದಿಲ್ಲ.'
                  : 'Your entire basket stays with ONE shop (orders are never split). See what is available, what is unavailable, or switch to a shop with all items.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Smart Basket Fulfillment"
            className="rounded-xl border border-[#E5DFD3] bg-white p-2 text-[#4E534D] hover:bg-[#F3EFE6] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 space-y-5">
          {/* 1. Required Basket + Quick Missing Item Search */}
          <section className="rounded-2xl border border-[#ECE7DC] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingBasket className="h-4 w-4 text-[#236B48]" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#3C413B]">
                  {lang === 'kn'
                    ? `ನಿಮ್ಮ ಬುಟ್ಟಿ ವಸ್ತುಗಳು (${evaluation.combinedBasket.length})`
                    : `Your Basket Items (${evaluation.combinedBasket.length})`}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setShowAddPicker((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#C5DEC9] bg-[#EAF5EE] px-2.5 py-1 text-[11px] font-semibold text-[#1E5C3E] hover:bg-[#dcefe2] cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>
                  {showAddPicker
                    ? lang === 'kn'
                      ? 'ಹುಡುಕಾಟ ಮುಚ್ಚಿ'
                      : 'Hide Item Search'
                    : lang === 'kn'
                      ? 'ಲಭ್ಯವಿಲ್ಲದ ವಸ್ತು ಸೇರಿಸಿ'
                      : 'Add Unavailable / Missing Item'}
                </span>
              </button>
            </div>

            {evaluation.combinedBasket.length === 0 ? (
              <p className="mt-2.5 text-xs text-[#666B64]">
                {lang === 'kn'
                  ? 'ಕೆಳಗಿನ ಹುಡುಕಾಟದಿಂದ ಬೇಕಾದ ವಸ್ತುಗಳನ್ನು ಸೇರಿಸಿ — ಎಲ್ಲಾ ವಸ್ತುಗಳಿರುವ ಒಂದೇ ಅಂಗಡಿಯನ್ನು ಹುಡುಕೋಣ.'
                  : 'Add items below to check which single shop has your entire basket in stock.'}
              </p>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                {evaluation.combinedBasket.map((entry) => {
                  const statusItem = selectedShopCandidate?.itemStatuses.find(
                    (s) => s.productId === entry.productId
                  );
                  const product = crossShopCatalog.productMap[entry.productId];
                  if (!product) return null;
                  const unitCfg =
                    statusItem?.unitConfig ??
                    crossShopCatalog.items.find(
                      (i) => i.product.id === entry.productId
                    )?.defaultUnitConfig;
                  if (!unitCfg) return null;

                  return (
                    <div
                      key={entry.productId}
                      className="inline-flex items-center gap-2 rounded-xl border border-[#ECE7DC] bg-[#FCFBF7] px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-semibold text-[#1F241F]">
                        {lang === 'kn' ? product.nameKn : product.nameEn}
                      </span>
                      <div className="inline-flex items-center rounded-lg border border-[#E5DFD3] bg-white">
                        <button
                          type="button"
                          onClick={() =>
                            handleStepRequiredQty(
                              entry.productId,
                              -unitCfg.stepBaseQty,
                              unitCfg.minOrderBaseQty
                            )
                          }
                          aria-label="Decrease quantity"
                          className="px-1.5 py-0.5 text-[#555A54] hover:text-[#1F241F] cursor-pointer"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="px-1.5 text-[11px] font-semibold tabular-nums text-[#236B48]">
                          {formatBaseQty(entry.quantity, unitCfg, lang)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleStepRequiredQty(
                              entry.productId,
                              unitCfg.stepBaseQty,
                              unitCfg.minOrderBaseQty
                            )
                          }
                          aria-label="Increase quantity"
                          className="px-1.5 py-0.5 text-[#555A54] hover:text-[#1F241F] cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveRequiredItem(entry.productId)}
                        aria-label="Remove item"
                        className="text-[#8C9189] hover:text-[#B84A27] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Compact Missing Item Search Drawer */}
            {showAddPicker && (
              <div className="mt-3 border-t border-[#F0EBE1] pt-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8C9189]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      lang === 'kn'
                        ? 'ವಸ್ತುವಿನ ಹೆಸರು ಹುಡುಕಿ (ಉದಾ: ಅಕ್ಕಿ, ಹಾಲು, ಬೆಲ್ಲ)...'
                        : 'Search any product to add (e.g. Milk, Rice, Onion, Oil)...'
                    }
                    className="w-full rounded-xl border border-[#DCE6DF] bg-[#FCFBF7] py-2 pl-8 pr-3 text-xs text-[#1F241F] focus:border-[#236B48] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="mt-2.5 grid max-h-52 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                  {filteredCatalogItems.map((entry) => {
                    const requiredQty =
                      getOriginalQty(entry.product.id) +
                      getTempQty(entry.product.id);
                    const isAdded = requiredQty > 0;
                    return (
                      <div
                        key={entry.product.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#ECE7DC] bg-[#FCFBF7] px-2.5 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#F0EBE1] bg-white p-1">
                            <ProductImage
                              src={entry.product.image}
                              alt={entry.product.nameEn}
                              fallbackIconClassName="h-4 w-4 text-[#9EA29A]"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[#1F241F]">
                              {lang === 'kn'
                                ? entry.product.nameKn
                                : entry.product.nameEn}
                            </p>
                            <p className="text-[10.5px] text-[#666B64]">
                              {entry.lowestPrice !== null
                                ? formatPricePerUnit(
                                    entry.lowestPrice,
                                    entry.defaultUnitConfig,
                                    lang
                                  )
                                : ''}{' '}
                              · Available at {entry.openShopCount} open shop
                              {entry.openShopCount === 1 ? '' : 's'}
                            </p>
                          </div>
                        </div>

                        {isAdded ? (
                          <span className="shrink-0 rounded-lg bg-[#EAF5EE] px-2 py-1 text-[10.5px] font-semibold text-[#1E5C3E]">
                            Added
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              handleAddMissingProduct(
                                entry.product,
                                entry.defaultUnitConfig.minOrderBaseQty
                              )
                            }
                            className="shrink-0 rounded-lg bg-[#236B48] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1B5539] cursor-pointer"
                          >
                            + Add
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {switchError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#F2D4C8] bg-[#FDF0EB] px-3.5 py-2.5 text-xs text-[#8E3519]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B84A27]" />
              <span>{switchError}</span>
            </div>
          )}

          {evaluation.combinedBasket.length > 0 && selectedShopCandidate && (
            <>
              {/* 2. Selected Shop Status Overview */}
              {(() => {
                const badge = getFulfilmentStatusBadge(selectedShopCandidate);
                const BadgeIcon = badge.icon;
                const availableItems =
                  selectedShopCandidate.itemStatuses.filter(
                    (i) => i.isSufficient
                  );
                const unavailableItems =
                  selectedShopCandidate.itemStatuses.filter(
                    (i) => !i.isSufficient
                  );
                const unavailableEverywhereItems = unavailableItems.filter(
                  (i) => !nearbySuggestionByProductId[i.productId]
                );
                const availableSubtotal =
                  Math.round(
                    availableItems.reduce((sum, i) => sum + i.lineTotal, 0) * 100
                  ) / 100;
                const availableDiscount =
                  availableSubtotal >= selectedShopCandidate.store.discountThreshold
                    ? selectedShopCandidate.store.discountAmount
                    : 0;
                const availableUpdatedTotal =
                  Math.round(Math.max(0, availableSubtotal - availableDiscount) * 100) /
                  100;

                return (
                  <section className="overflow-hidden rounded-2xl border-2 border-[#236B48]/35 bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECE7DC] bg-[#F4FAF6] px-4 py-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold border border-[#DCEAE1]"
                          style={{
                            color: selectedShopCandidate.store.accentHex,
                          }}
                        >
                          {selectedShopCandidate.store.monogram}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-[#236B48] px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white">
                              {lang === 'kn' ? 'ಆಯ್ದ ಅಂಗಡಿ' : 'Selected Shop'}
                            </span>
                            <h3 className="text-sm font-semibold text-[#1F241F]">
                              {lang === 'kn'
                                ? selectedShopCandidate.store.nameKn
                                : selectedShopCandidate.store.nameEn}
                            </h3>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                selectedShopCandidate.liveStatus.isOpen
                                  ? 'bg-[#EAF5EE] text-[#1D5A3C]'
                                  : 'bg-[#FDF0EB] text-[#A23B1D]'
                              }`}
                            >
                              {selectedShopCandidate.liveStatus.isOpen
                                ? 'OPEN'
                                : 'CLOSED'}
                            </span>
                          </div>
                          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5F645E]">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {selectedShopCandidate.distanceKm} km
                            </span>
                            <span>•</span>
                            <span>
                              {lang === 'kn'
                                ? selectedShopCandidate.liveStatus
                                    .formattedDetailedKn
                                : selectedShopCandidate.liveStatus
                                    .formattedDetailedEn}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${badge.className}`}
                        >
                          <BadgeIcon className="h-3.5 w-3.5" />
                          <span>{badge.label}</span>
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
                      {/* Available Products */}
                      <div className="rounded-xl border border-[#D4E7DA] bg-[#F9FCFA] p-3">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1E5C3E]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>
                            {lang === 'kn'
                              ? `ಸೇರಿಸಲಾದ ಲಭ್ಯ ವಸ್ತುಗಳು (${availableItems.length})`
                              : `Included Available Products (${availableItems.length})`}
                          </span>
                        </p>
                        {availableItems.length === 0 ? (
                          <p className="mt-2 text-xs text-[#666B64]">
                            None of your requested items are currently in stock here.
                          </p>
                        ) : (
                          <ul className="mt-2 space-y-1.5">
                            {availableItems.map((item) => (
                              <li
                                key={item.productId}
                                className="flex items-center justify-between gap-2 text-xs text-[#1F241F]"
                              >
                                <span className="truncate">
                                  {lang === 'kn' ? item.nameKn : item.nameEn}{' '}
                                  <span className="text-[#666B64]">
                                    ({item.quantityLabel})
                                  </span>
                                </span>
                                <span className="font-semibold tabular-nums text-[#236B48]">
                                  ₹{item.lineTotal}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Unavailable Products (with automatic nearby search or Out of Stock – Not Available Nearby) */}
                      <div className="rounded-xl border border-[#F2D4C8] bg-[#FFF9F7] p-3">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#A23B1D]">
                          <XCircle className="h-3.5 w-3.5" />
                          <span>
                            {lang === 'kn'
                              ? `ಲಭ್ಯವಿಲ್ಲದ ವಸ್ತುಗಳು (${unavailableItems.length})`
                              : `Excluded Unavailable Products (${unavailableItems.length})`}
                          </span>
                        </p>
                        {unavailableItems.length === 0 ? (
                          <p className="mt-2 text-xs text-[#236B48] font-medium">
                            All basket items are in stock at this shop!
                          </p>
                        ) : (
                          <ul className="mt-2 space-y-2">
                            {unavailableItems.map((item) => {
                              const nearbyBest =
                                nearbySuggestionByProductId[item.productId] ??
                                null;
                              return (
                                <li
                                  key={item.productId}
                                  className="text-xs text-[#8E3519]"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate font-medium">
                                      {lang === 'kn' ? item.nameKn : item.nameEn}{' '}
                                      ({item.quantityLabel})
                                    </span>
                                    <span className="shrink-0 text-[10.5px] font-semibold text-[#B84A27]">
                                      {!item.inStock
                                        ? 'Out of Stock'
                                        : `Only ${item.availableLabel}`}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[11px]">
                                    {nearbyBest ? (
                                      <span className="font-medium text-[#8E5B0C]">
                                        {lang === 'kn'
                                          ? `ಪರ್ಯಾಯ ಅಂಗಡಿ: ${nearbyBest.store.nameKn} (${nearbyBest.distanceKm} km · ₹${nearbyBest.lineTotal})`
                                          : `Suggested nearby shop: ${nearbyBest.store.nameEn} (${nearbyBest.distanceKm} km · ${nearbyBest.isOpen ? 'Open' : 'Closed'} · ₹${nearbyBest.lineTotal})`}
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-[#A23B1D]">
                                        {lang === 'kn'
                                          ? 'ಸ್ಟಾಕ್ ಇಲ್ಲ – ಹತ್ತಿರದ ಅಂಗಡಿಗಳಲ್ಲೂ ಲಭ್ಯವಿಲ್ಲ'
                                          : 'Out of Stock – Not Available Nearby'}
                                      </span>
                                    )}
                                  </p>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    </div>

                    {/* Automatic Notification When Unavailable Items Exist */}
                    {unavailableItems.length > 0 && (
                      <div className="mx-4 mb-3 rounded-xl border border-[#F2D4C8] bg-[#FDF6F3] p-3 text-xs space-y-2">
                        <p className="font-semibold text-[#8E3519]">
                          {unavailableEverywhereItems.length > 0
                            ? lang === 'kn'
                              ? `${unavailableEverywhereItems.length} ವಸ್ತುಗಳು ಹತ್ತಿರದ ಅಂಗಡಿಗಳಲ್ಲೂ ಲಭ್ಯವಿಲ್ಲ.`
                              : `${unavailableEverywhereItems.length} product(s) could not be found anywhere (Out of Stock – Not Available Nearby).`
                            : lang === 'kn'
                              ? `${unavailableItems.length} ವಸ್ತುಗಳು ಈ ಅಂಗಡಿಯಲ್ಲಿ ಲಭ್ಯವಿಲ್ಲ (ಹತ್ತಿರದ ಅಂಗಡಿಯಲ್ಲಿ ಲಭ್ಯ).`
                              : `${unavailableItems.length} product(s) are unavailable at ${selectedShopCandidate.store.nameEn} (alternative nearby shop suggested).`}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {availableItems.length > 0 && (
                            <button
                              type="button"
                              onClick={handleProceedWithAvailableAtSelected}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#236B48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1B5539] cursor-pointer"
                            >
                              <PackageCheck className="h-3.5 w-3.5" />
                              <span>
                                {lang === 'kn'
                                  ? `ಲಭ್ಯವಿರುವ ವಸ್ತುಗಳೊಂದಿಗೆ ಮುಂದುವರಿಯಿರಿ (₹${availableUpdatedTotal})`
                                  : `Proceed with Available Items (₹${availableUpdatedTotal})`}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setShowReviewAllList((prev) => !prev)
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#D9D2C3] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F241F] hover:bg-[#F8F5EE] cursor-pointer"
                          >
                            <span>
                              {showReviewAllList
                                ? lang === 'kn'
                                  ? 'ಪಟ್ಟಿ ವಿವರ ಮರೆಮಾಡಿ'
                                  : 'Hide Full Review'
                                : lang === 'kn'
                                  ? 'ದಿನಸಿ ಪಟ್ಟಿ ಪರಿಶೀಲಿಸಿ'
                                  : 'Review Grocery List'}
                            </span>
                          </button>

                          {onCancelOrder && (
                            <button
                              type="button"
                              onClick={() => {
                                onCancelOrder();
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#F2D4C8] bg-white px-3 py-1.5 text-xs font-semibold text-[#A23B1D] hover:bg-[#FDF0EB] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                              <span>
                                {lang === 'kn'
                                  ? 'ಆರ್ಡರ್ ರದ್ದುಮಾಡಿ'
                                  : 'Cancel Order'}
                              </span>
                            </button>
                          )}
                        </div>

                        {showReviewAllList && (
                          <div className="mt-2 space-y-1.5 border-t border-[#F0D9CE] pt-2.5">
                            {selectedShopCandidate.itemStatuses.map((item) => {
                              const altBest =
                                nearbySuggestionByProductId[item.productId];
                              return (
                                <div
                                  key={item.productId}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[11px]"
                                >
                                  <span className="font-medium text-[#1F241F]">
                                    {lang === 'kn' ? item.nameKn : item.nameEn} (
                                    {item.quantityLabel})
                                  </span>
                                  {item.isSufficient ? (
                                    <span className="font-semibold text-[#1E5C3E]">
                                      Included · In Stock · ₹{item.lineTotal}
                                    </span>
                                  ) : altBest ? (
                                    <span className="font-semibold text-[#8E5B0C]">
                                      Excluded · Available nearby at{' '}
                                      {altBest.store.nameEn} (
                                      {altBest.distanceKm} km)
                                    </span>
                                  ) : (
                                    <span className="font-semibold text-[#A23B1D]">
                                      Excluded · Out of Stock – Not Available Nearby
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Action Bar for Selected Shop */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECE7DC] bg-[#FCFBF7] px-4 py-2.5">
                      <span className="text-xs text-[#555A54] tabular-nums">
                        {unavailableItems.length > 0
                          ? lang === 'kn'
                            ? 'ನವೀಕರಿಸಿದ ಮೊತ್ತ (ಲಭ್ಯವಿರುವ ವಸ್ತುಗಳು ಮಾತ್ರ): '
                            : 'Updated Order Total (available items only): '
                          : 'Estimated Basket Total: '}
                        <strong className="text-[#1F241F]">
                          ₹{availableUpdatedTotal}
                        </strong>
                      </span>

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedShopCandidate.isCompleteAndOpen && (
                          <button
                            type="button"
                            disabled={
                              switchingStoreId === selectedShopCandidate.store.id
                            }
                            onClick={() =>
                              void handleTransferToSingleShop(
                                selectedShopCandidate
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#236B48] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1B5539] disabled:opacity-60 cursor-pointer"
                          >
                            {switchingStoreId ===
                            selectedShopCandidate.store.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <PackageCheck className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {tempMissingItems.length > 0
                                ? 'Confirm Basket at Selected Shop'
                                : 'Keep Selected Shop'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  </section>
                );
              })()}

              {/* 3. Other Single-Store Options */}
              {alternativeShopCandidates.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4E534D]">
                      {lang === 'kn'
                        ? 'ಇತರ ಏಕ-ಅಂಗಡಿ ಆಯ್ಕೆಗಳು (ಬುಟ್ಟಿ ವಿಭಜಿಸುವುದಿಲ್ಲ)'
                        : 'Other Single-Shop Options (Ranked by Full Availability)'}
                    </h3>
                    {evaluation.bestOpenCompleteShop &&
                      evaluation.bestOpenCompleteShop.store.id !==
                        selectedShopCandidate.store.id && (
                        <span className="rounded-lg bg-[#EAF5EE] px-2 py-0.5 text-[11px] font-semibold text-[#1E5C3E]">
                          Best Match: {evaluation.bestOpenCompleteShop.store.nameEn}
                        </span>
                      )}
                  </div>

                  <div className="space-y-2.5">
                    {alternativeShopCandidates.map((candidate) => {
                      const badge = getFulfilmentStatusBadge(candidate);
                      const BadgeIcon = badge.icon;
                      const avail = candidate.itemStatuses.filter(
                        (s) => s.isSufficient
                      );
                      const unavail = candidate.itemStatuses.filter(
                        (s) => !s.isSufficient
                      );
                      const isSwitching =
                        switchingStoreId === candidate.store.id;

                      return (
                        <div
                          key={candidate.store.id}
                          className={`rounded-2xl border bg-white p-3.5 transition-colors ${
                            candidate.isCompleteAndOpen
                              ? 'border-[#C5DEC9]'
                              : 'border-[#ECE7DC]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold"
                                style={{
                                  backgroundColor: candidate.store.washHex,
                                  color: candidate.store.accentHex,
                                }}
                              >
                                {candidate.store.monogram}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="text-sm font-semibold text-[#1F241F]">
                                    {lang === 'kn'
                                      ? candidate.store.nameKn
                                      : candidate.store.nameEn}
                                  </p>
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                      candidate.liveStatus.isOpen
                                        ? 'bg-[#EAF5EE] text-[#1D5A3C]'
                                        : 'bg-[#FDF0EB] text-[#A23B1D]'
                                    }`}
                                  >
                                    {candidate.liveStatus.isOpen
                                      ? 'OPEN'
                                      : 'CLOSED'}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5F645E] tabular-nums">
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="h-3 w-3" />
                                    {candidate.distanceKm} km
                                  </span>
                                  <span>•</span>
                                  <span className="inline-flex items-center gap-1">
                                    <Truck className="h-3 w-3" />
                                    {candidate.isDeliveryAvailable === false
                                      ? 'Pickup Only'
                                      : 'Delivery & Pickup'}
                                  </span>
                                  <span>•</span>
                                  <span className="font-semibold text-[#1F241F]">
                                    Est. ₹{candidate.totalBasketPrice}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${badge.className}`}
                            >
                              <BadgeIcon className="h-3.5 w-3.5" />
                              <span>{badge.label}</span>
                            </span>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F4EFE6] pt-2.5 text-[11px]">
                            <div className="space-y-1 text-[#555A54]">
                              {avail.length > 0 && (
                                <p className="text-[#1E5C3E]">
                                  <strong>Available ({avail.length}):</strong>{' '}
                                  {avail
                                    .map((i) =>
                                      lang === 'kn' ? i.nameKn : i.nameEn
                                    )
                                    .join(', ')}
                                </p>
                              )}
                              {unavail.length > 0 && (
                                <p className="text-[#A23B1D]">
                                  <strong>
                                    Unavailable ({unavail.length}):
                                  </strong>{' '}
                                  {unavail
                                    .map((i) =>
                                      lang === 'kn' ? i.nameKn : i.nameEn
                                    )
                                    .join(', ')}
                                </p>
                              )}
                            </div>

                            {candidate.isCompleteAndOpen ? (
                              <button
                                type="button"
                                disabled={isSwitching}
                                onClick={() =>
                                  void handleTransferToSingleShop(candidate)
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#236B48] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1B5539] disabled:opacity-60 cursor-pointer shrink-0"
                              >
                                {isSwitching ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Store className="h-3.5 w-3.5" />
                                )}
                                <span>Switch Entire Basket to This Shop</span>
                              </button>
                            ) : (
                              <span className="text-[11px] font-medium text-[#7A7E77] shrink-0">
                                {!candidate.liveStatus.isOpen
                                  ? 'Currently Closed'
                                  : 'Missing items'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
