import { Link } from 'react-router-dom'

// material-ui
import { ButtonBase } from '@mui/material'

// project imports
import config from '@/config'
import { useWorkspaceUi } from '@/views/workspace-ui/preference'
import Logo from '@/ui-component/extended/Logo'

// ==============================|| MAIN LOGO ||============================== //

const LogoSection = () => {
    const { enabled } = useWorkspaceUi()
    return (
        <ButtonBase disableRipple component={Link} to={enabled ? '/workspace/home' : config.defaultPath}>
            <Logo />
        </ButtonBase>
    )
}

export default LogoSection
