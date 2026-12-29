import { createRouter, useLocation, useNavigate } from "@solidjs/router";
import { render, type JSX } from "@solidjs/web";
import { createEffect, For, Show, onSettled } from "solid-js";
import { handleBillingReturn } from "./membership";
import { Landing } from "./landing";
import { Login, hasToken } from "./login";
import { Icon, Brand } from "./common";
import { Closet, Dialogs } from "./closet";
import { Outfits, Planner, Stats } from "./pages";
import {
  status,
  setStatus,
  record,
  load,
  setToday,
  error,
  dialog,
  busy,
  reset,
  apply,
  filter,
  clearFilter,
  show,
  message,
  sitePreview,
} from "./state";
import { iso } from "./model";
import "./style.css";

const Router = createRouter({
  routes: [
    { path: "/", component: Closet },
    { path: "/login", component: Closet },
    { path: "/outfits", component: Outfits },
    { path: "/planner", component: Planner },
    { path: "/stats", component: Stats },
    { path: "*404", component: Closet },
  ],
});
const menu = [
  ["/", "Closet", "closet"],
  ["/outfits", "Outfits", "outfits"],
  ["/planner", "Planner", "planner"],
  ["/stats", "Stats", "stats"],
] as const;
const initials = () =>
  record()
    ?.user.email.split("@")[0]
    .split(/[._-]/)
    .map((w) => w[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();
function Root(props: { children: JSX.Element }) {
  const loc = useLocation(),
    go = useNavigate();
  createEffect(
    () => [status(), loc.pathname] as const,
    ([s, p]) => {
      if (s === "ready" && !menu.some(([url]) => url === p))
        go("/", { replace: true });
      if (!sitePreview && s === "guest" && p !== "/" && p !== "/login")
        go("/login", { replace: true });
    },
  );
  onSettled(() => {
    if (hasToken()) setStatus("guest");
    else void load().then(handleBillingReturn);
    const wake = () => {
      setToday(iso());
      if (status() === "ready") void load(true);
    };
    const revisit = (e: PageTransitionEvent) => {
      if (e.persisted) void load();
    };
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", revisit);
    return () => {
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", revisit);
    };
  });
  return (
    <Show
      when={status() === "ready"}
      fallback={
        <Show
          when={
            !sitePreview &&
            loc.pathname === "/" &&
            (status() === "guest" || status() === "loading")
          }
          fallback={<Login />}
        >
          <Landing />
        </Show>
      }
    >
      <header>
        <div class="shell top">
          <a href="/" aria-label="Vutadex home" onClick={reset}>
            <Brand />
          </a>
          <nav aria-label="Main">
            <For each={menu}>
              {([url, title, icon]) => (
                <a
                  href={url}
                  class={loc.pathname === url ? "here" : ""}
                  onClick={reset}
                >
                  <Icon name={icon} />
                  {title}
                </a>
              )}
            </For>
          </nav>
          <div class="profile">
            <button
              class={"icon " + (filter().favorite ? "liked" : "")}
              aria-label="Favorites"
              onClick={() => {
                const favorite = !filter().favorite;
                reset();
                apply({ ...clearFilter, favorite });
                go("/");
              }}
            >
              <Icon name="heart" filled={filter().favorite} />
            </button>
            <i />
            <button
              class="avatar"
              aria-label="Closet settings"
              onClick={() => show("account")}
            >
              <span>{initials()}</span>
              <Icon name="down" />
            </button>
          </div>
        </div>
      </header>
      <main class="shell">
        <Show when={error() && !dialog()}>
          <div class="alert" role="alert">
            {error()} <button onClick={() => location.reload()}>Reload</button>
          </div>
        </Show>
        {props.children}
      </main>
      <Dialogs />
      <Show when={message() || busy()}>
        <div class="toast" role="status">
          {busy() ? "Saving…" : message()}
        </div>
      </Show>
    </Show>
  );
}
render(
  () => <Router>{(props) => <Root>{props.children}</Root>}</Router>,
  document.querySelector("#app")!,
);
