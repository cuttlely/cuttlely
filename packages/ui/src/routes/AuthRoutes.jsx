import { lazy } from 'react'

import client from '@/api/client'
import { workspaceSwitchSuccess } from '@/store/reducers/authSlice'
import Logo from '@/ui-component/extended/Logo'
import Loadable from '@/ui-component/loading/Loadable'
import AuthLayout from '@/layout/AuthLayout'
import { RequireAuth } from '@/routes/RequireAuth'
import { GITHUB_STEP_PATH } from '@/utils/firstRun'

const CliLogin = Loadable(lazy(() => import('@/views/auth/cliLogin')))
const ResolveLoginPage = Loadable(lazy(() => import('@/views/auth/login')))
const SignInPage = Loadable(lazy(() => import('@/views/auth/signIn')))
const OwnerRecoveryPage = Loadable(lazy(() => import('@/views/auth/ownerRecovery')))
const RegisterPage = Loadable(lazy(() => import('@/views/auth/register')))
const VerifyEmailPage = Loadable(lazy(() => import('@/views/auth/verify-email')))
const ConfirmEmailChangePage = Loadable(lazy(() => import('@/views/auth/confirm-email-change')))
const ForgotPasswordPage = Loadable(lazy(() => import('@/views/auth/forgotPassword')))
const ResetPasswordPage = Loadable(lazy(() => import('@/views/auth/resetPassword')))
const LocalAcceptPage = Loadable(lazy(() => import('@/views/auth/localAccept')))
const UnauthorizedPage = Loadable(lazy(() => import('@/views/auth/unauthorized')))
const RateLimitedPage = Loadable(lazy(() => import('@/views/auth/rateLimited')))
const OrganizationSetupPage = Loadable(lazy(() => import('@/views/organization/index')))
const LicenseExpiredPage = Loadable(lazy(() => import('@/views/auth/expired')))
const GithubStepPage = Loadable(lazy(() => import('@/views/setup/GithubStep')))
const ServerSetupPage = Loadable(lazy(() => import('@/views/serversetup')))

const AuthRoutes = {
    path: '/',
    element: <AuthLayout />,
    children: [
        {
            // The interactive options request verifies the session, including a fresh SSO return.
            path: '/cli-login',
            element: <CliLogin client={client} workspaceSwitchSuccess={workspaceSwitchSuccess} Logo={Logo} />
        },
        {
            path: '/login',
            element: <ResolveLoginPage />
        },
        {
            path: '/signin',
            element: <SignInPage />
        },
        {
            path: '/owner-recovery',
            element: <OwnerRecoveryPage />
        },
        {
            path: '/register',
            element: <RegisterPage />
        },
        {
            path: '/verify',
            element: <VerifyEmailPage />
        },
        {
            path: '/confirm-email-change',
            element: <ConfirmEmailChangePage />
        },
        {
            path: '/forgot-password',
            element: <ForgotPasswordPage />
        },
        {
            path: '/reset-password',
            element: <ResetPasswordPage />
        },
        {
            path: '/local-accept',
            element: <LocalAcceptPage />
        },
        {
            path: '/unauthorized',
            element: <UnauthorizedPage />
        },
        {
            path: '/rate-limited',
            element: <RateLimitedPage />
        },
        {
            path: '/setup',
            element: <ServerSetupPage />
        },
        {
            // Older first-run addresses. Both open the single setup page.
            path: '/organization-setup',
            element: <OrganizationSetupPage />
        },
        {
            path: '/server-setup',
            element: <OrganizationSetupPage />
        },
        {
            path: '/license-expired',
            element: <LicenseExpiredPage />
        },
        {
            // First-run setup, optional GitHub step. Signed in; the GitHub routes themselves are owner-only.
            path: GITHUB_STEP_PATH,
            element: (
                <RequireAuth>
                    <GithubStepPage />
                </RequireAuth>
            )
        }
    ]
}

export default AuthRoutes
