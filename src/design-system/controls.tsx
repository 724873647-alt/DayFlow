import { forwardRef } from "react";
import type { ComponentPropsWithoutRef } from "react";
import "./controls.css";

export const Button = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button">>(
  function Button({ className = "", type = "button", ...props }, ref) {
    return <button {...props} ref={ref} type={type} className={`df-button ${className}`} />;
  },
);

export const TextInput = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<"input">>(
  function TextInput({ className = "", ...props }, ref) {
    return <input {...props} ref={ref} className={`df-input ${className}`} />;
  },
);
