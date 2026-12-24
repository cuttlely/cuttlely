// assets
import {
    IconTrash,
    IconFileUpload,
    IconFileExport,
    IconCopy,
    IconMessage,
    IconDatabaseExport,
    IconAdjustmentsHorizontal,
    IconUsers,
    IconTemplate,
    IconDatabaseSearch,
    IconCalendar
} from '@tabler/icons-react'

// constant
const icons = {
    IconTrash,
    IconFileUpload,
    IconFileExport,
    IconCopy,
    IconMessage,
    IconDatabaseExport,
    IconAdjustmentsHorizontal,
    IconUsers,
    IconTemplate,
    IconDatabaseSearch,
    IconCalendar
}

// ==============================|| SETTINGS MENU ITEMS ||============================== //

const settings = {
    id: 'settings',
    title: '',
    type: 'group',
    children: [
        {
            id: 'viewMessages',
            title: 'View Messages',
            type: 'item',
            url: '',
            icon: icons.IconMessage
        },
        {
            id: 'viewLeads',
            title: 'View Leads',
            type: 'item',
            url: '',
            icon: icons.IconUsers
        },
        {
            id: 'viewUpsertHistory',
            title: 'Upsert History',
            type: 'item',
            url: '',
            icon: icons.IconDatabaseExport,
            permission: 'chatflows:view'
        },
        {
            id: 'chatflowConfiguration',
            title: 'Configuration',
            type: 'item',
            url: '',
            permission: 'chatflows:config',
            icon: icons.IconAdjustmentsHorizontal
        },
        {
            id: 'saveAsTemplate',
            title: 'Save As Template',
            type: 'item',
            url: '',
            icon: icons.IconTemplate,
            permission: 'templates:flowexport'
        },
        {
            id: 'duplicateChatflow',
            title: 'Duplicate Chatflow',
            type: 'item',
            url: '',
            icon: icons.IconCopy,
            permission: 'chatflows:duplicate'
        },
        {
            id: 'importAndVerify',
            title: 'Import & verify',
            type: 'item',
            url: '',
            icon: icons.IconFileUpload,
            permission: 'chatflows:import'
        },
        {
            id: 'loadChatflow',
            title: 'Load Cuttlely JSON',
            type: 'item',
            url: '',
            icon: icons.IconFileUpload,
            permission: 'chatflows:import'
        },
        {
            id: 'loadLangflow',
            title: 'Import Langflow JSON',
            type: 'item',
            url: '',
            icon: icons.IconFileUpload,
            permission: 'chatflows:import'
        },
        {
            id: 'exportChatflow',
            title: 'Export Chatflow',
            type: 'item',
            url: '',
            icon: icons.IconFileExport,
            permission: 'chatflows:export'
        },
        {
            id: 'deleteChatflow',
            title: 'Delete Chatflow',
            type: 'item',
            url: '',
            icon: icons.IconTrash,
            permission: 'chatflows:delete'
        }
    ]
}

export const settingsForCanvas = (isHarnessCanvas, showPinnedQueries = true) => {
    if (!isHarnessCanvas) return settings
    const children = []
    for (const item of settings.children) {
        children.push({
            ...item,
            title: item.title.replaceAll('Chatflow', 'Harness')
        })
        if (showPinnedQueries && item.id === 'chatflowConfiguration') {
            children.push({
                id: 'testPinnedQueries',
                title: 'Test pinned queries',
                type: 'item',
                url: '',
                permission: 'chatflows:config',
                icon: icons.IconDatabaseSearch
            })
        }
        if (item.id === 'chatflowConfiguration') {
            children.push({
                id: 'harnessSchedule',
                title: 'Schedule',
                type: 'item',
                url: '',
                icon: icons.IconCalendar
            })
        }
    }
    return {
        ...settings,
        children
    }
}

export default settings
