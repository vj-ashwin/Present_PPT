"use client";

import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getFirebaseAuth } from "@/lib/firebase/client";

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface UseAuthResult {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

function toAuthUser(user: User): AuthUser {
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
  };
}

export function useAuth(): UseAuthResult {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const startAuthListener = async () => {
      // Yield once so state updates caused by an initialization failure happen
      // after the effect has finished mounting.
      await Promise.resolve();
      if (cancelled) return;

      try {
        const auth = getFirebaseAuth();
        unsubscribe = onAuthStateChanged(
          auth,
          (firebaseUser) => {
            if (cancelled) return;

            if (firebaseUser) {
              setUser(toAuthUser(firebaseUser));
              setError(null);
            } else {
              setUser(null);
            }

            setLoading(false);
          },
          (authError) => {
            if (cancelled) return;
            setUser(null);
            setError(authError.message);
            setLoading(false);
          },
        );
      } catch (authError) {
        // Missing or malformed NEXT_PUBLIC_FIREBASE_* values must never leave
        // the page stuck on a loading state.
        if (!cancelled) {
          setUser(null);
          setError(
            authError instanceof Error
              ? authError.message
              : "Firebase authentication could not start.",
          );
          setLoading(false);
        }
      }
    };

    void startAuthListener();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const signIn = useCallback(async () => {
    setError(null);

    try {
      const credential = await signInWithPopup(
        getFirebaseAuth(),
        new GoogleAuthProvider(),
      );
      await credential.user.getIdToken();
      router.replace("/dashboard");
    } catch (authError) {
      const code =
        authError && typeof authError === "object" && "code" in authError
          ? String((authError as { code?: unknown }).code)
          : "";

      // A double-clicked button or a superseded popup is not a failure.
      if (code === "auth/cancelled-popup-request") {
        return;
      }

      // Browsers and in-app webviews that block the popup can still sign in
      // through a full-page redirect; Firebase resumes the session on return.
      if (code === "auth/popup-blocked") {
        try {
          await signInWithRedirect(getFirebaseAuth(), new GoogleAuthProvider());
          return;
        } catch {
          setError(
            "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.",
          );
          return;
        }
      }

      const message =
        authError instanceof Error ? authError.message : "Google sign-in failed.";
      setError(message);

      // Closing the popup is a normal user action; show the message instead
      // of creating an unhandled promise rejection.
      if (code === "auth/popup-closed-by-user") {
        return;
      }

      throw authError;
    }
  }, [router]);

  const signOut = useCallback(async () => {
    setError(null);

    try {
      await firebaseSignOut(getFirebaseAuth());
      setUser(null);
      router.replace("/signin");
    } catch (authError) {
      // The local session is cleared even if the network call fails; send the
      // user to the sign-in page so they are not trapped in a stale navbar.
      setUser(null);
      setError(
        authError instanceof Error ? authError.message : "Sign out failed.",
      );
      router.replace("/signin");
    }
  }, [router]);

  const getIdToken = useCallback(
    async (forceRefresh = false): Promise<string | null> => {
      const currentUser = getFirebaseAuth().currentUser;
      if (!currentUser) return null;
      return currentUser.getIdToken(forceRefresh);
    },
    [],
  );

  return { user, loading, error, signIn, signOut, getIdToken };
}

/**
 * useAuth plus a redirect for pages that must not render private project data
 * to a signed-out visitor.
 */
export function useRequireAuth(): UseAuthResult {
  const auth = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!auth.loading && !auth.user) {
      router.replace("/signin");
    }
  }, [auth.loading, auth.user, router]);

  return auth;
}
