import type { Event } from "@speechify/core";
import { useEffect, useReducer, useState } from "react";
import { connect } from "./sidecar.ts";
import { initial, next, type Status, stopped } from "./status.ts";

type Action = { readonly event: Event } | { readonly exited: true };

const reduce = (status: Status, action: Action) =>
  "exited" in action ? stopped(status) : next(status, action.event);

export const useStatus = () => {
  const [status, dispatch] = useReducer(reduce, initial);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let active = true;
    const disconnect = connect({
      onEvent: (event) => active && dispatch({ event }),
      onExit: () => active && dispatch({ exited: true }),
      onFailure: (message) => active && dispatch({ event: { _tag: "Failed", message } }),
    }).then((stop) => {
      if (active) setConnected(true);
      return stop;
    });
    return () => {
      active = false;
      void disconnect.then((stop) => stop());
    };
  }, []);

  return { status, connected };
};
