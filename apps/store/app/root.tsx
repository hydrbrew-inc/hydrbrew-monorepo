import "@fontsource-variable/cabin"; // Supports weights 400-700
import "@fontsource-variable/newsreader"; // Supports weights 200-900
import { TooltipProvider } from "@radix-ui/react-tooltip";
import type { SeoConfig } from "@shopify/hydrogen";
import { Analytics, getSeoMeta, useNonce } from "@shopify/hydrogen";
import { useThemeSettings, withWeaverse } from "@weaverse/hydrogen";
import { type CSSProperties, useEffect } from "react";
import type { LinksFunction, LoaderFunctionArgs, MetaArgs } from "react-router";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useRouteError,
  useRouteLoaderData,
} from "react-router";
import type { ThemeSettings } from "~/types/weaverse";
import { loadCriticalData, loadDeferredData } from "./.server/root";
// Header, Footer, ScrollingAnnouncement removed — replaced by Weaverse sections
import { CustomAnalytics } from "./components/root/custom-analytics";
import { CartStoreSync } from "./components/cart/store";
import { GenericError } from "./components/root/generic-error";
import { GlobalLoading } from "./components/root/global-loading";
// NewsletterPopup removed — email capture handled by Weaverse sections
import { NotFound } from "./components/root/not-found";
import styles from "./styles/app.css?url";
import { DEFAULT_LOCALE } from "./utils/const";
import { captureReferrerCode } from "./utils/referrer";
import { GlobalStyle } from "./weaverse/style";

export type RootLoader = typeof loader;

export const links: LinksFunction = () => {
  return [
    { rel: "preconnect", href: "https://cdn.shopify.com" },
    { rel: "preconnect", href: "https://shop.app" },
    { rel: "preconnect", href: "https://www.googletagmanager.com" },
    { rel: "preconnect", href: "https://fonts.googleapis.com" },
    { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
    {
      rel: "stylesheet",
      href: "https://fonts.googleapis.com/css2?family=Urbanist:wght@300;400;500;700;800&family=Roboto+Mono:wght@400;700&family=Space+Grotesk:wght@400;500;700&display=swap",
    },
    { rel: "preload", as: "image", href: "https://i.imgur.com/VzCUpeT.png", fetchPriority: "high" },
    { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
    { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
  ];
};

export async function loader(args: LoaderFunctionArgs) {
  // Start fetching non-critical data without blocking time to first byte
  const deferredData = loadDeferredData(args);

  // Await the critical data required to render initial state of the page
  const criticalData = await loadCriticalData(args);

  return {
    ...deferredData,
    ...criticalData,
  };
}

export const meta = ({ data }: MetaArgs<typeof loader>) => {
  return getSeoMeta(data?.seo as SeoConfig);
};

function App() {
  const { search } = useLocation();

  // Stash the VL referrer before the visitor navigates off the share link.
  useEffect(() => {
    captureReferrerCode(search);
  }, [search]);

  return <Outlet />;
}

export function ErrorBoundary({ error }: { error: Error }) {
  const routeError: { status?: number; data?: any } = useRouteError();
  const isRouteError = isRouteErrorResponse(routeError);

  let pageType = "page";

  if (isRouteError && routeError.status === 404) {
    pageType = routeError.data || pageType;
  }

  return isRouteError ? (
    routeError.status === 404 ? (
      <NotFound type={pageType} />
    ) : (
      <GenericError
        error={{ message: `${routeError.status} ${routeError.data}` }}
      />
    )
  ) : (
    <GenericError error={error instanceof Error ? error : undefined} />
  );
}

export const Layout = withWeaverse(function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const location = useLocation();
  const nonce = useNonce();
  const data = useRouteLoaderData<RootLoader>("root");
  const locale = data?.selectedLocale ?? DEFAULT_LOCALE;
  const { topbarHeight, topbarText } = useThemeSettings<ThemeSettings>();

  // Bypass Weaverse theme layout for Hydrogen dev tools
  // See: https://github.com/Weaverse/pilot/issues/321
  if (
    location.pathname === "/subrequest-profiler" ||
    location.pathname === "/graphiql"
  ) {
    return children;
  }

  return (
    <html lang={locale.language}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta
          name="google-site-verification"
          content="bgo6bZcXlZdVOmOQlQV9wUS8XIQN7IXH-9u4_kI7X7E"
        />
        <script
          id="shopify-features"
          type="application/json"
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              accessToken: data?.consent?.storefrontAccessToken ?? "",
            }),
          }}
        />
        {/*
         * Pre-initialize window.Shopify as a configurable plain object BEFORE
         * the Shopify account.js web component loads. account.js defines
         * window.Shopify as non-configurable, which later breaks Hydrogen's
         * <ShopifyAnalytics> when it calls Object.defineProperty(window, 'Shopify', ...).
         * Setting it first via assignment ensures account.js reuses this object.
         */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: "window.Shopify = window.Shopify || {};",
          }}
        />
        <link rel="stylesheet" href={styles} />
        <Meta />
        <Links />
        <GlobalStyle />
        {/*
         * Shopify Storefront Web Components are split across two disjoint
         * feature bundles (NOT umbrella vs per-component):
         *   web-components.js          → <shopify-store>, <shopify-cart>,
         *                                 <shopify-catalog>, <shopify-context>,
         *                                 <shopify-data>, <shopify-media>, …
         *   web-components/account.js  → <shopify-account>,
         *                                 <shopify-customer-account-data>
         *
         * <shopify-account> is rendered inside <shopify-store> in this header
         * so both bundles must be loaded. account.js does dynamic-import a
         * chunked store-*.js to register <shopify-store>, but the chunk
         * arrives AFTER <shopify-account>'s connectedCallback fires, which
         * emits the visible warning
         *   [shopify-account] <shopify-store> custom element is not registered
         * and the account widget renders an empty slot.
         *
         * Use `defer` (not `async`): module scripts execute in document order
         * with defer, which is required — if account.js runs before
         * web-components.js, the same warning fires.
         */}
        <script
          type="module"
          src="https://cdn.shopify.com/storefront/web-components.js"
          defer
          nonce={nonce}
        />
        <script
          type="module"
          src="https://cdn.shopify.com/storefront/web-components/account.js"
          defer
          nonce={nonce}
        />
        {data?.metaPixelId && (
          <>
            <script
              nonce={nonce}
              suppressHydrationWarning
              // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted pixel init, ID from env var
              dangerouslySetInnerHTML={{
                __html: `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${data.metaPixelId}');fbq('track','PageView');`,
              }}
            />
            <noscript
              // biome-ignore lint/security/noDangerouslySetInnerHtml: standard Meta Pixel noscript fallback
              dangerouslySetInnerHTML={{
                __html: `<img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=${data.metaPixelId}&ev=PageView&noscript=1"/>`,
              }}
            />
          </>
        )}
        {data?.gaMeasurementId && (
          <>
            <script
              nonce={nonce}
              suppressHydrationWarning
              // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted GA4 init, ID from env var
              dangerouslySetInnerHTML={{
                __html: `window.dataLayer=window.dataLayer||[];window.gtag=function gtag(){window.dataLayer.push(arguments)};gtag('js',new Date());gtag('config','${data.gaMeasurementId}',{send_page_view:false});`,
              }}
            />
            <script
              async
              nonce={nonce}
              src={`https://www.googletagmanager.com/gtag/js?id=${data.gaMeasurementId}`}
            />
          </>
        )}
        {data?.klaviyoPublicKey && (
          <script
            async
            type="text/javascript"
            src={`https://static.klaviyo.com/onsite/js/klaviyo.js?company_id=${data.klaviyoPublicKey}`}
            nonce={nonce}
          />
        )}
      </head>
      <body
        style={
          {
            "--initial-topbar-height": `${topbarText ? topbarHeight : 0}px`,
          } as CSSProperties
        }
        className="bg-background text-body antialiased"
      >
        {data ? (
          <Analytics.Provider
            cart={data.cart}
            shop={data.shop}
            consent={data.consent}
          >
            <CartStoreSync />
            <TooltipProvider disableHoverableContent>
              <div
                className="flex min-h-screen flex-col"
                key={`${locale.language}-${locale.country}`}
              >
                <main id="mainContent" className="grow">
                  {children}
                </main>
              </div>
            </TooltipProvider>
            <CustomAnalytics />
          </Analytics.Provider>
        ) : (
          children
        )}
        <GlobalLoading />
        {/* Organization schema. Product and FAQ schema are emitted elsewhere -
            adding them here would create conflicting duplicates. */}
        <script
          type="application/ld+json"
          nonce={nonce}
          suppressHydrationWarning
          // biome-ignore lint/security/noDangerouslySetInnerHtml: static JSON-LD, no user input
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Organization",
              name: "hydrbrew°",
              legalName: "Hydrbrew, Inc.",
              url: "https://shop.hydrbrew.com/",
              logo: "https://shop.hydrbrew.com/cdn/shop/files/0bf82a61-2c7b-454e-96c1-b0e55ab24539.png",
              description:
                "Functional iced coffee in a 12oz can — 85mg caffeine, 200mg L-theanine, 200mg Lion's Mane, and 255mg electrolytes — built for steady afternoon focus without the crash.",
              foundingDate: "2026-08-11",
              founders: [
                { "@type": "Person", name: "Louis Caverly" },
                { "@type": "Person", name: "Fawne Caverly" },
              ],
              address: {
                "@type": "PostalAddress",
                addressLocality: "Leucadia",
                addressRegion: "CA",
                addressCountry: "US",
              },
              sameAs: [
                "https://hydrbrew.com/",
                "https://www.instagram.com/tryhydrbrew/",
              ],
              contactPoint: {
                "@type": "ContactPoint",
                email: "support@hydrbrew.com",
                contactType: "customer support",
              },
            }),
          }}
        />
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
});

export default App;
