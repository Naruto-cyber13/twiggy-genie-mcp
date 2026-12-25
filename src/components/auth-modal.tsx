"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, LoaderCircle, X } from "lucide-react";
import type { PublicUser } from "@/lib/auth";
import { CITIES } from "@/lib/constants/cities";
import type { Diet } from "@/lib/security/guardrails";

type AuthMode = "login" | "signup" | "profile";
type Profile = Pick<
  PublicUser,
  "id" | "email" | "name" | "city" | "address" | "diet" | "allergens" | "defaultBudget"
>;

interface AuthModalProps {
  mode: AuthMode;
  user: Profile | null;
  onClose: () => void;
  onSaved: (profile: Profile) => void;
}

async function readResponse(response: Response) {
  const result: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof result === "object" && result !== null && "message" in result
        ? String(result.message)
        : "The request could not be completed.";
    throw new Error(message);
  }
  return result as { user: Profile };
}

export function AuthModal({ mode: initialMode, user, onClose, onSaved }: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState(user?.email ?? "");
  const [password, setPassword] = useState("");
  const [name, setName] = useState(user?.name ?? "");
  const [city, setCity] = useState(user?.city ?? "Bengaluru");
  const [address, setAddress] = useState(user?.address ?? "");
  const [diet, setDiet] = useState<Diet>(user?.diet ?? "veg");
  const [allergens, setAllergens] = useState(user?.allergens.join(", ") ?? "");
  const [budget, setBudget] = useState(String(user?.defaultBudget ?? 500));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      let endpoint = "/api/auth/signup";
      let body: Record<string, unknown>;
      if (mode === "profile") {
        endpoint = "/api/auth/me";
        body = {
          name,
          city,
          address,
          diet,
          allergens: allergens.split(",").map((item) => item.trim()).filter(Boolean),
          defaultBudget: Number(budget),
        };
      } else if (mode === "login") {
        endpoint = "/api/auth/login";
        body = { email, password };
      } else {
        body = {
          email,
          password,
          name,
          city,
          address,
          diet,
          allergens: allergens.split(",").map((item) => item.trim()).filter(Boolean),
          defaultBudget: Number(budget),
        };
      }
      const response = await fetch(endpoint, {
        method: mode === "profile" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const result = await readResponse(response);
      onSaved(result.user);
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not save your details.");
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode === "profile" ? "Your food profile" : mode === "signup" ? "Create your account" : "Welcome back";

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button className="icon-button modal-close" type="button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
        {mode !== "login" && mode !== "signup" && (
          <span className="eyebrow">PERSONALIZE YOUR GENIE</span>
        )}
        <h2 id="auth-title">{title}</h2>
        <p className="muted">
          {mode === "login"
            ? "Sign in to see menus that fit your preferences."
            : mode === "profile"
              ? "Your saved profile keeps every order safe and personal."
              : "A few details help Genie find the right meal for you."}
        </p>
        <form className="stack-form" onSubmit={submit}>
          {mode !== "login" && (
            <label>
              Your name
              <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} />
            </label>
          )}
          {mode !== "profile" && (
            <>
              <label>
                Email
                <input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  type="email"
                  autoComplete="email"
                  required
                />
              </label>
              <label>
                Password
                <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  minLength={mode === "login" ? 1 : 8}
                  required
                />
              </label>
            </>
          )}
          {mode !== "login" && (
            <>
              <div className="form-grid">
                <label>
                  City
                  <select value={city} onChange={(event) => setCity(event.target.value)}>
                    {CITIES.map((option) => <option key={option}>{option}</option>)}
                  </select>
                </label>
                <label>
                  Diet
                  <select value={diet} onChange={(event) => setDiet(event.target.value as Diet)}>
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-vegetarian</option>
                  </select>
                </label>
              </div>
              <label>
                Delivery address
                <input
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="Add a delivery address"
                  maxLength={500}
                />
              </label>
              <label>
                Allergens to avoid
                <input
                  value={allergens}
                  onChange={(event) => setAllergens(event.target.value)}
                  placeholder="e.g. peanuts, dairy"
                />
              </label>
              <label>
                Usual meal budget <span className="muted">(₹)</span>
                <input
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                  type="number"
                  min={0}
                  step={1}
                />
              </label>
            </>
          )}
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button className="button button-primary full-width" disabled={busy} type="submit">
            {busy ? <LoaderCircle className="spin" size={18} /> : null}
            {mode === "profile" ? "Save profile" : mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>
        {mode !== "profile" ? (
          <button
            className="text-button mode-switch"
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "signup" : "login");
              setError("");
            }}
          >
            {mode === "login" ? "New to Twiggy Genie? Create an account" : "Already have an account? Sign in"}
          </button>
        ) : (
          <button className="text-button mode-switch" type="button" onClick={() => setMode("login")}>
            <ArrowLeft size={15} /> Back to sign in
          </button>
        )}
      </section>
    </div>
  );
}
