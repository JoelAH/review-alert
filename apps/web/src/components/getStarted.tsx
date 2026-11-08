"use client";

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast, ToastContainer } from 'react-toastify';
import "react-toastify/dist/ReactToastify.css";
import { Button } from "@mui/material";
import { handleGoogleSignIn, handleAuthError } from '@/lib/utils/authHandlers';

export interface GetStartedProps {
  /** Button text */
  children?: React.ReactNode;
  /** Button variant */
  variant?: 'text' | 'outlined' | 'contained';
  /** Button color */
  color?: 'inherit' | 'primary' | 'secondary' | 'success' | 'error' | 'info' | 'warning';
  /** Button size */
  size?: 'small' | 'medium' | 'large';
  /** Redirect path after successful authentication */
  redirectTo?: string;
  /** Show toast notifications */
  showToast?: boolean;
}

export default function GetStarted({ 
  children = "Get Started Now",
  variant = "contained",
  color = "primary",
  size = "large",
  redirectTo = "/dashboard",
  showToast = true
}: GetStartedProps) {
    const router = useRouter();
    const [errors, setErrors] = useState<string>('');

    useEffect(() => {
        if (errors && showToast) {
            toast.error(errors, {
                position: "top-right"
            });
        }
    }, [errors, showToast])

    const onGoogleSignIn = () => {
        setErrors(''); // Clear previous errors
        handleGoogleSignIn(router, {
            redirectTo,
            onError: (error) => handleAuthError(error, setErrors)
        });
    }

    return (
        <>
            {showToast && <ToastContainer />}
            <Button 
              onClick={onGoogleSignIn} 
              variant={variant} 
              color={color} 
              size={size}
            >
                {children}
            </Button>
        </>
    )
}