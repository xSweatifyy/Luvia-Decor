export type PageRoute = 'home' | 'catalog' | 'custom-order' | 'gallery' | 'contact' | 'cart' | 'terms' | 'privacy' | 'admin' | 'gift-card' | 'gift-card-balance' | 'complaint' | 'account';

export interface ProductCategory { id: string; name: string; hiddenFromCatalog?: boolean; visibleFrom?: string | null; visibleUntil?: string | null; }
export type ProductBadge = 'Bestseller'|'Novinka'|'Akce'|'Limitovaná edice'|'Na zakázku'|'Na objednání'|'Oblíbené';
export interface Product { id:string; sku?:string; stockQuantity?:number; warehouseId?:number; title:string; category:string; price:number; saleOriginalPrice?:number; saleOriginalCompareAtPrice?:number; saleLabel?:string; salePercent?:number; saleOriginalBadge?:ProductBadge|null; isPriceFrom?:boolean; pricePrefix?:string; compareAtPrice?:number; description:string; shortDescription?:string; details?:string[]; imageUrl:string; gallery?:string[]; badge?:ProductBadge; inStock:boolean; featured?:boolean; hiddenFromCatalog?:boolean; dimensions?:string; materials?:string; estimatedDelivery?:string; }
export interface CartItem { product:Product; quantity:number; customNote?:string; }
export interface OrderItem { productId:string; title:string; price:number; quantity:number; imageUrl:string; customNote?:string; category?:string; }
export interface OrderCustomer { fullName:string; email:string; phone:string; street:string; city:string; zip:string; country:string; note?:string; }
export type DeliveryMethod = 'address'|'pickup_point'|'personal_pickup';
export type DeliveryCarrier = string;
export interface DeliverySelection { method:DeliveryMethod; carrier?:DeliveryCarrier; pickupPoint?:string; }
export interface ShippingCarrierConfig { enabled:boolean; address:number; pickup_point:number; }
export interface ShippingConfig { carriers:Record<string, ShippingCarrierConfig>; personalPickup:{ enabled:boolean; price:number; label:string; }; }
export type OrderStatus = 'nova'|'zpracovava_se'|'zaplaceno'|'u_prepravce'|'odeslano'|'dokonceno'|'zruseno';
export interface Order { id:string; orderNumber:string; createdAt:string; customer:OrderCustomer; items:OrderItem[]; subtotal:number; shipping:number; discount?:number; couponCode?:string; totalPrice:number; delivery?:DeliverySelection; status:OrderStatus; resendSent?:boolean; resendError?:string; }
export interface GalleryItem { id:string; title:string; category:string; imageUrl:string; imageUrls?:string[]; description?:string; }
export interface Review { id:string; author:string; city:string; rating:number; text:string; date:string; occasion?:string; }
export interface MaintenanceBannerConfig { enabled:boolean; variant:'maintenance'|'warning'|'info'|'closed'; title:string; message:string; reason?:string; dateFrom?:string; dateTo?:string; until?:string; }
export interface PlannedSaleConfig { enabled:boolean; title:string; discountPercent:number; startsAt:string; endsAt?:string|null; }
export interface SiteConfig { plannedSale?:PlannedSaleConfig|null; siteName:string; slogan:string; logoText:string; logoImageUrl?:string; faviconUrl?:string; responsiblePerson:string; registeredOffice:string; ico:string; supportEmail:string; ordersEmail:string; phone:string; phoneDisplay:string; phone2:string; phone2Display:string; whatsapp:string; whatsappDisplay:string; instagramUrl:string; facebookUrl:string; consultationUrl:string; mapAddress:string; mapEmbedUrl:string; announcement:{enabled:boolean;text:string;linkText?:string;linkPage?:PageRoute}; maintenanceMode?:boolean; maintenanceMode?:boolean; maintenanceBanner?:MaintenanceBannerConfig; hero:{badge:string;title:string;titleEmphasis:string;subtitle:string;primaryCtaText:string;secondaryCtaText:string;bgImageUrl:string}; about:{subtitle:string;title:string;quote:string;p1:string;p2:string;p3:string;imageUrl:string;ownerName:string;ownerRole:string;stat1Number:string;stat1Label:string;stat2Number:string;stat2Label:string;stat3Number:string;stat3Label:string}; customBanner:{title:string;subtitle:string;buttonText:string;imageUrl:string}; resend:{apiKey:string;senderEmail:string;notifyEmail:string}; shipping?:ShippingConfig; }
export interface Coupon { id:string; code:string; type:'percent'|'fixed'|'shipping'; value:number; active:boolean; createdAt:string; startsAt?:string|null; expiresAt?:string|null; maxUses?:number|null; usesCount?:number; categoryIds?:string[]; note?:string; remainingValue?:number; originalValue?:number; giftVoucher?:boolean; shippingScope?:'all'|'carrier'; shippingCarrier?:'DPD'|'Zásilkovna'; }
export type AdminPermission = 'admin'|'editor'|'read_only';
export type AdminProfileRole = 'Majitel'|'Spolumajitel'|'Web Developer'|'Ostatní personál';
export interface AdminUser { id:string; email:string; name:string; role:AdminPermission; profileRole?:AdminProfileRole; profileNotes?:string; profilePhone?:string; profileTitle?:string; createdAt:string; lastLogin?:string; }
export interface CustomerAddress { id:string; label:string; fullName:string; phone:string; street:string; city:string; zip:string; country:string; }
export interface CustomerCollection { id:string; name:string; note?:string; productIds:string[]; createdAt:string; updatedAt:string; }
export interface CustomerPreferences { styles:string[]; colors:string[]; }
export interface CustomerAccount { id:string; email:string; name:string; phone:string; createdAt:string; lastLogin?:string; addresses:CustomerAddress[]; favorites:string[]; collections:CustomerCollection[]; preferences:CustomerPreferences; }
export interface ToastMessage { id:string; type:'success'|'error'|'info'; title:string; message?:string; }