"""Names of banks in India, for labelling demo accounts. Names only: ATLAS has no link to any of them.

From RBI's list of scheduled commercial banks, https://www.rbi.org.in/Scripts/bs_viewcontent.aspx?Id=3657,
read on 2026-12-25, shortened to the names people use. Banks merge and close, so check it again now and then.
"""

_GROUPS = {
    "Public sector": """State Bank of India; Bank of Baroda; Bank of India; Bank of Maharashtra; Canara Bank;
        Central Bank of India; Indian Bank; Indian Overseas Bank; Punjab & Sind Bank; Punjab National Bank; UCO Bank;
        Union Bank of India""",
    "Private": """HDFC Bank; ICICI Bank; Axis Bank; Kotak Mahindra Bank; IndusInd Bank; YES Bank; IDFC FIRST Bank; IDBI Bank;
        Federal Bank; Bandhan Bank; RBL Bank; South Indian Bank; Karnataka Bank; Karur Vysya Bank; City Union Bank; CSB Bank;
        DCB Bank; Dhanlaxmi Bank; Jammu & Kashmir Bank; Nainital Bank; Tamilnad Mercantile Bank""",
    "Foreign": """Citibank; HSBC; Standard Chartered Bank; DBS Bank India; Deutsche Bank; Barclays Bank; Bank of America;
        American Express Banking Corporation; J.P. Morgan Chase Bank; BNP Paribas; AB Bank; ANZ Bank;
        Bank of Bahrain and Kuwait; Bank of Ceylon; Bank of China; Bank of Nova Scotia; Credit Agricole; CTBC Bank;
        Doha Bank; Emirates NBD Bank; First Abu Dhabi Bank; FirstRand Bank; ICBC; Industrial Bank of Korea; KEB Hana Bank;
        Kookmin Bank; Mashreq Bank; Maybank Indonesia; Mizuho Bank; MUFG Bank; NatWest Markets; NongHyup Bank;
        Qatar National Bank; Rabobank; SBM Bank India; Sberbank; Shinhan Bank; Societe Generale; Sonali Bank;
        Sumitomo Mitsui Banking Corporation; UBS; United Overseas Bank; VTB Bank; Woori Bank""",
    "Small finance": """AU Small Finance Bank; Capital Small Finance Bank; Equitas Small Finance Bank; ESAF Small Finance Bank;
        Jana Small Finance Bank; Shivalik Small Finance Bank; slice Small Finance Bank; Suryoday Small Finance Bank;
        Ujjivan Small Finance Bank; Unity Small Finance Bank; Utkarsh Small Finance Bank""",
    "Payments": "Airtel Payments Bank; Fino Payments Bank; India Post Payments Bank; NSDL Payments Bank",
    "Regional rural": """Andhra Pradesh Grameena Bank; Arunachal Pradesh Rural Bank; Assam Gramin Bank; Bihar Gramin Bank;
        Chhattisgarh Gramin Bank; Gujarat Gramin Bank; Haryana Gramin Bank; Himachal Pradesh Gramin Bank;
        Jammu and Kashmir Grameen Bank; Jharkhand Gramin Bank; Karnataka Grameena Bank; Kerala Grameena Bank;
        Madhya Pradesh Gramin Bank; Maharashtra Gramin Bank; Manipur Rural Bank; Meghalaya Rural Bank; Mizoram Rural Bank;
        Nagaland Rural Bank; Odisha Grameen Bank; Puducherry Grama Bank; Punjab Gramin Bank; Rajasthan Gramin Bank;
        Tamil Nadu Grama Bank; Telangana Grameena Bank; Tripura Gramin Bank; Uttar Pradesh Gramin Bank;
        Uttarakhand Gramin Bank; West Bengal Gramin Bank""",
}

# Other things people type when looking for a bank.
_ALSO = {
    "State Bank of India": "sbi", "Punjab National Bank": "pnb", "Bank of Baroda": "bob", "Bank of India": "boi",
    "Bank of Maharashtra": "bom", "Central Bank of India": "cbi", "Indian Overseas Bank": "iob", "Union Bank of India": "ubi",
    "Citibank": "citi city bank", "HSBC": "hongkong and shanghai banking corporation", "Karur Vysya Bank": "kvb",
    "City Union Bank": "cub", "South Indian Bank": "sib", "Jammu & Kashmir Bank": "j&k jk and", "YES Bank": "yes",
    "ANZ Bank": "australia and new zealand", "ICBC": "industrial and commercial bank of china", "India Post Payments Bank": "ippb",
    "Tamilnad Mercantile Bank": "tmb tamil nadu", "Punjab & Sind Bank": "psb and", "Standard Chartered Bank": "scb",
}

BANKS = [{"name": " ".join(name.split()), "group": group, "also": _ALSO.get(" ".join(name.split()), "")}
         for group, names in _GROUPS.items() for name in names.split(";")]
BANK_NAMES = frozenset(bank["name"] for bank in BANKS)
