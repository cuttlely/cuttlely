import { HARNESS_LABEL } from '@/ui-component/flow/buildChoices'

// assets
import {
    IconUsersGroup,
    IconHierarchy,
    IconBuildingStore,
    IconKey,
    IconTool,
    IconLock,
    IconRobot,
    IconVariable,
    IconFiles,
    IconStack2,
    IconUsers,
    IconLockCheck,
    IconListCheck,
    IconDatabaseImport,
    IconDatabase,
    IconClipboardCheck,
    IconChartHistogram,
    IconChartBar,
    IconShield,
    IconHistory,
    IconServerCog,
    IconFileText,
    IconListDetails
} from '@tabler/icons-react'

// constant
const icons = {
    IconHierarchy,
    IconUsersGroup,
    IconBuildingStore,
    IconKey,
    IconTool,
    IconLock,
    IconRobot,
    IconVariable,
    IconFiles,
    IconStack2,
    IconUsers,
    IconLockCheck,
    IconListCheck,
    IconDatabaseImport,
    IconDatabase,
    IconClipboardCheck,
    IconChartHistogram,
    IconChartBar,
    IconShield,
    IconHistory,
    IconServerCog,
    IconFileText,
    IconListDetails
}

// ==============================|| DASHBOARD MENU ITEMS ||============================== //

const dashboard = {
    id: 'dashboard',
    title: '',
    type: 'group',
    children: [
        {
            id: 'primary',
            title: 'Build',
            type: 'group',
            children: [
                {
                    id: 'harnesses',
                    title: HARNESS_LABEL,
                    caption: 'A lead agent with specialists that your app calls by name',
                    type: 'item',
                    url: '/harnesses',
                    icon: icons.IconUsersGroup,
                    breadcrumbs: true,
                    permission: 'chatflows:view'
                },
                {
                    id: 'agentflows',
                    title: 'Agentflows',
                    caption: 'Step-by-step workflows on a visual canvas',
                    type: 'item',
                    url: '/agentflows',
                    icon: icons.IconUsersGroup,
                    breadcrumbs: true,
                    permission: 'agentflows:view'
                },
                {
                    id: 'chatflows',
                    title: 'Chatflows',
                    caption: 'A single chat assistant or simple AI app',
                    type: 'item',
                    url: '/chatflows',
                    icon: icons.IconHierarchy,
                    breadcrumbs: true,
                    permission: 'chatflows:view'
                },
                {
                    id: 'assistants',
                    title: 'Assistants',
                    caption: 'Ready-made assistants with their own instructions',
                    type: 'item',
                    url: '/assistants',
                    icon: icons.IconRobot,
                    breadcrumbs: true,
                    permission: 'assistants:view'
                },
                {
                    id: 'marketplaces',
                    title: 'Templates',
                    caption: 'Working examples you can copy and change',
                    type: 'item',
                    url: '/marketplaces',
                    icon: icons.IconBuildingStore,
                    breadcrumbs: true,
                    permission: 'templates:marketplace,templates:custom'
                }
            ]
        },
        {
            id: 'data',
            title: 'Data & dashboards',
            type: 'group',
            children: [
                {
                    id: 'dashflows',
                    title: 'Dashflows',
                    type: 'item',
                    url: '/dashflows',
                    icon: icons.IconChartBar,
                    breadcrumbs: true,
                    permission: 'dashflows:view,chatflows:view,dashflows:design,dashflows:publish,dashflows:manage,chatflows:update',
                    configFlag: 'DASH_FLOWS'
                },
                {
                    id: 'dashflows-sql',
                    title: 'SQL datasets',
                    caption: 'Saved read-only SQL queries that feed Dashflows cards',
                    type: 'item',
                    url: '/dashflows-sql',
                    icon: icons.IconChartBar,
                    permission: 'dashflows:author-sql',
                    configFlag: 'DASH_FLOWS'
                },
                {
                    id: 'etl',
                    title: 'ETL',
                    type: 'item',
                    url: '/etl',
                    icon: icons.IconDatabaseImport,
                    breadcrumbs: true,
                    permission: 'chatflows:view'
                },
                {
                    id: 'document-stores',
                    title: 'Document Stores',
                    caption: 'Files and pages your agents can search',
                    type: 'item',
                    url: '/document-stores',
                    icon: icons.IconFiles,
                    breadcrumbs: true,
                    permission: 'documentStores:view'
                }
            ]
        },
        {
            id: 'quality',
            title: 'Test & monitor',
            type: 'group',
            children: [
                {
                    id: 'executions',
                    title: 'Executions',
                    type: 'item',
                    url: '/executions',
                    icon: icons.IconListCheck,
                    breadcrumbs: true,
                    permission: 'executions:view'
                },
                {
                    id: 'datasets',
                    title: 'Datasets',
                    caption: 'Test questions and expected answers for evaluations',
                    type: 'item',
                    url: '/datasets',
                    activeRoutes: ['/dataset_rows'],
                    icon: icons.IconDatabase,
                    breadcrumbs: true,
                    permission: 'datasets:view'
                },
                {
                    id: 'evaluators',
                    title: 'Evaluators',
                    type: 'item',
                    url: '/evaluators',
                    icon: icons.IconClipboardCheck,
                    breadcrumbs: true,
                    permission: 'evaluators:view'
                },
                {
                    id: 'evaluations',
                    title: 'Evaluations',
                    type: 'item',
                    url: '/evaluations',
                    activeRoutes: ['/evaluation_results'],
                    icon: icons.IconChartHistogram,
                    breadcrumbs: true,
                    permission: 'evaluations:view'
                },
                {
                    id: 'usage',
                    title: 'Usage',
                    type: 'item',
                    url: '/usage',
                    icon: icons.IconChartBar,
                    breadcrumbs: true,
                    permission: 'chatflows:view,agentflows:view'
                }
            ]
        },
        {
            id: 'connections',
            title: 'Connect & secure',
            type: 'group',
            children: [
                {
                    id: 'tools',
                    title: 'Tools',
                    type: 'item',
                    url: '/tools',
                    icon: icons.IconTool,
                    breadcrumbs: true,
                    permission: 'tools:view'
                },
                {
                    id: 'credentials',
                    title: 'Credentials',
                    type: 'item',
                    url: '/credentials',
                    icon: icons.IconLock,
                    breadcrumbs: true,
                    permission: 'credentials:view'
                },
                {
                    id: 'variables',
                    title: 'Variables',
                    type: 'item',
                    url: '/variables',
                    icon: icons.IconVariable,
                    breadcrumbs: true,
                    permission: 'variables:view'
                },
                {
                    id: 'apikey',
                    title: 'Access Keys',
                    type: 'item',
                    url: '/apikey',
                    icon: icons.IconKey,
                    breadcrumbs: true,
                    permission: 'apikeys:view'
                }
            ]
        },
        {
            id: 'management',
            title: 'Admin',
            type: 'collapse',
            icon: icons.IconShield,
            children: [
                {
                    id: 'users',
                    title: 'Users',
                    type: 'item',
                    url: '/users',
                    icon: icons.IconUsers,
                    breadcrumbs: true,
                    display: 'feat:users',
                    permission: 'users:manage'
                },
                {
                    id: 'workspaces',
                    title: 'Teams',
                    type: 'item',
                    url: '/workspaces',
                    // A team's members page belongs to Teams too.
                    activeRoutes: ['/workspace-users'],
                    icon: icons.IconStack2,
                    breadcrumbs: true,
                    display: 'feat:workspaces',
                    permission: 'workspace:view'
                },
                {
                    id: 'roles',
                    title: 'Roles',
                    type: 'item',
                    url: '/roles',
                    icon: icons.IconLockCheck,
                    breadcrumbs: true,
                    display: 'feat:roles',
                    permission: 'roles:manage'
                },
                {
                    id: 'authenticationSettings',
                    title: 'Auth / SSO',
                    type: 'item',
                    url: '/authentication-settings',
                    icon: icons.IconShield,
                    breadcrumbs: true,
                    permission: 'authentication:manage'
                },
                {
                    id: 'serverMetrics',
                    title: 'Server Metrics',
                    type: 'item',
                    url: '/server-metrics',
                    icon: icons.IconChartHistogram,
                    breadcrumbs: true,
                    permission: 'server:owner'
                },
                {
                    // Server-wide: only the organization owner sees it (no role holds this permission).
                    id: 'serverSettings',
                    title: 'Server Settings',
                    type: 'item',
                    url: '/server-settings',
                    icon: icons.IconServerCog,
                    breadcrumbs: true,
                    permission: 'server:owner'
                },
                {
                    id: 'serverLogs',
                    title: 'Logs',
                    type: 'item',
                    url: '/logs',
                    icon: icons.IconFileText,
                    breadcrumbs: true,
                    permission: 'logs:view'
                },
                {
                    id: 'auditLog',
                    title: 'Audit log',
                    type: 'item',
                    url: '/audit',
                    icon: icons.IconListDetails,
                    breadcrumbs: true,
                    permission: 'audit:view'
                },
                {
                    // Server-wide: only the organization owner sees it (no role holds this permission).
                    id: 'versionHistory',
                    title: 'Version History',
                    type: 'item',
                    url: '/version-history',
                    icon: icons.IconHistory,
                    breadcrumbs: true,
                    permission: 'server:owner'
                }
            ]
        }
    ]
}

export default dashboard
