import { Alert } from '@mui/material'
import PropTypes from 'prop-types'

export default function SqlConnectionHelp({ harness }) {
    return (
        <Alert severity='info'>
            <strong>No approved tables for new SQL datasets on {harness}.</strong>
            <p>
                To use a saved query, return to the dashboard and choose an existing source. You can also start with a spreadsheet using
                <strong> Use my data</strong>.
            </p>
            <details>
                <summary>How can the harness owner enable SQL datasets?</summary>
                <ol>
                    <li>
                        In this workspace, open <strong>{harness}</strong> and select the specialist’s <strong>Postgres (MCP)</strong> node.
                    </li>
                    <li>
                        Under <strong>Data source → Database connection</strong>, choose a saved read-only credential. Select at least one
                        approved item in <strong>Tables and views</strong>.
                    </li>
                    <li>
                        Under <strong>What it can see</strong>, turn on <strong>Allow team SQL datasets in Dashflows</strong>. Team SQL
                        authors can query all selected tables. Use a separate node if the current selection is too broad.
                    </li>
                    <li>Save and publish the harness. Check the connections again in Dashflows.</li>
                </ol>
                If setup is complete, ask an admin to check the team’s <code>dashflows:author-sql</code> permission, credential access and
                the server’s pinned query setting.
            </details>
        </Alert>
    )
}
SqlConnectionHelp.propTypes = { harness: PropTypes.string.isRequired }
