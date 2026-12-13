-- Synthetic presentation fixture for Sales overview. Use a disposable training database.
-- These are illustrative summary observations, not customer or opportunity records.
CREATE TABLE public.grasp_sales_demo (
    panel text NOT NULL,
    ordinal integer NOT NULL,
    label text NOT NULL,
    amount numeric(18, 2) NOT NULL,
    PRIMARY KEY (panel, ordinal)
);

INSERT INTO public.grasp_sales_demo (panel, ordinal, label, amount) VALUES
    ('open-pipeline', 1, 'Synthetic open pipeline', 48624000),
    ('booked-acv', 1, 'Synthetic YTD booked ACV', 71839351),
    ('deals', 1, 'Synthetic deals in motion', 1285),
    ('retention', 1, 'Synthetic realized retention percent', 77.96),
    ('composition', 1, 'Renewal', 670),
    ('composition', 2, 'New business', 380),
    ('composition', 3, 'Expansion', 235),
    ('trajectory', 1, '2025 Q1', 18400000),
    ('trajectory', 2, '2025 Q2', 24600000),
    ('trajectory', 3, '2025 Q3', 21800000),
    ('trajectory', 4, '2025 Q4', 31200000),
    ('trajectory', 5, '2026 Q1', 27500000),
    ('trajectory', 6, '2026 Q2', 38100000),
    ('trajectory', 7, '2026 Q3', 33600000),
    ('trajectory', 8, '2026 Q4', 22400000);
