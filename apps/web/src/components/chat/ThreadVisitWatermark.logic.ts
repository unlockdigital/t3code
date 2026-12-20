import type { AnyRouter } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { isThreadRoutePathname } from "../../threadRoutes";

export function threadRouteViewingAtom(router: AnyRouter, ref: ScopedThreadRef) {
  return Atom.make((get) => {
    // The outgoing chat stays mounted until the destination finishes loading.
    get.addFinalizer(
      router.subscribe("onBeforeLoad", ({ toLocation }) =>
        get.setSelf(isThreadRoutePathname(toLocation.pathname, ref)),
      ),
    );
    return isThreadRoutePathname(router.state.location.pathname, ref);
  }).pipe(Atom.withLabel("thread-route-viewed"));
}
