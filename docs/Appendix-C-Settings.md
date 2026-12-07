# Appendix C - All configuration settings (reference application)

Read-only export of the settings definitions behind Tools > Options ("Business Configuration"): **809 settings on 25 pages**.
Section = where the page sits in the left-hand list in the Professional edition; "other" pages belong to modules or editions not shown there.
Type: *number* or *text* where the setting takes a typed value; otherwise a tick box or drop-down. Help is the app's own explanation, where it has a usable one.

## Pages at a glance

| Page | Section | Settings |
|---|---|---|
| Additional Settings | Masters Setting | 10 |
| Master Settings | Masters Setting | 17 |
| General settings | Masters Setting | 83 |
| Billing | Sales | 86 |
| Common Settings | Sales | 43 |
| Bill Print Setting | Sales | 26 |
| Bill Offer Settings | Sales | 26 |
| Billing Rate Setting | Sales | 18 |
| Bill Serial Options | other | 6 |
| Invoice Type wise Profile Setting | other | 17 |
| Item Wise Option | Sales | 30 |
| Proforma setting | Sales | 18 |
| Sale Return | Sales | 55 |
| Picking Slip Options | other | 17 |
| PrePrint Design | other | 23 |
| Purchase Settings | Purchase | 108 |
| Stock Value Options | other | 6 |
| Stock and Sales Report(Advanced Options) | other | 42 |
| Production | other | 17 |
| Branch tranfer | other | 36 |
| Accounts Config | other | 42 |
| Approval config | Approval config | 4 |
| Audit Config | other | 3 |
| Scrolling Options | other | 11 |
| Earnsmart | other | 65 |

## Additional Settings (Masters Setting)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Minimum number of days once data sync must happen to HO | number | Minimum number of days once data sync must happen to HO. If user given 5 days means minimum 5 days once data sync happens to HO other wise POS will not allow the user to login t... |
| 2 | Delete old Indents even un-supplied |  |  |
| 3 | Delete Qty- Free For All Product |  |  |
| 4 | Set to Zero For All Product Qty |  |  |
| 5 | Tax format |  |  |
| 6 | Tax Code Wise Filter |  |  |
| 7 | Octroi Calculation On |  |  |
| 8 | Currency Rupees | text |  |
| 9 | Currency Paise | text |  |
| 10 | Search Option Large Font size |  |  |

## Master Settings (Masters Setting)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Show Stock batch only in batchwise Offer in Productmaster |  |  |
| 2 | Need to show executive REP Only for mapping in customer master |  | This option is used to display only Local REP only for the customer to map in the rep column. Mfr rep cannot be mapped for the customer |
| 3 | Maintain the item wise Rack number maintenance at HQ level only ? (Yes - HO only; No-Local modification (Applicable only in HQ environment) |  | Want to maintain the item wise Rack number at HO/HQ level (or) Outlet level? Yes-No modification is allowed at local. Only from HQ it can be assigned. (Applicable to the HQ envi... |
| 4 | Auto Insert Customer vs Mfr mapping details while creating customer itself |  | Marked --> Created cusomer details insert automatically in Customer vs Mfr mapping details Unmarked--> Created cusomer details not insert automatically in Customer vs Mfr mappin... |
| 5 | Maintain the mfr master allow billing at HQ level only |  | Marked --> Mfr master allow billing option maintain only from HQ unmarked-->Mfr Master allow billing option can maintain in outlet level |
| 6 | DL Expiry Date Mandatory in Customer Master |  | Enable to make DL Expiry Date Mandatory in Customer Master |
| 7 | Maintain the MFR Master Active Status at HQ level only |  | Marked --> Mfr master Active Status option maintain only from HQ unmarked-->Mfr Master Active Status option can maintain in outlet level |
| 8 | Restrict Creating, Editing and Deleting of Customers in Customer Master |  | Enabling this option will disable New, Modify and Delete buttons in Customer Master. This is a user wise Option. |
| 9 | Product Code Auto Number |  | This Option is used to set the code of the product while we create whether it is automatically generated or Manual Code |
| 10 | Customer Code Auto Number |  | This Option is used to set the code of the Customer while we create whether it is automatically generated or Manual Code |
| 11 | CST. Suffered Rate in Product Master |  |  |
| 12 | Show Stock Batch Only In Product Master |  | This Option is showing the stock batch only in product master |
| 13 | Modify in MultiCompany Mode |  |  |
| 14 | MFR wise Rack Number |  | This Option is used to set the rack for the product as per the Rack number selected in MFR Master |
| 15 | Show Personal Identifiable Information in Smart Reports |  |  |
| 16 | Print Phone number Below the address in Customer Master Envelope Format |  |  |
| 17 | Alias Code wise Customer Search |  | Enable Option to search customers using the assigned alias code in the following screens: - Sales Bill - Sales Return - Proforma - Quotation / Sales Order |

## General settings (Masters Setting)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow to edit rate details in Opening Stock entry |  |  |
| 2 | Allow Document Upload for Transactions |  | When enabled, document upload option will be available in transactions, wherever applicable. PDF or other supported documents can be attached for the transaction |
| 3 | Auto Document Upload |  | When enabled, document attachment window will automatically pop-out for supported transactions. |
| 4 | Hsn Code Length Valid from | number | Minimum length for validation HSN Code in product master and purchase Entry. |
| 5 | Block billing/Alert for Incomplete Entries after n days | number | Based on the Value,Alert will show in incomplete entry opening and billing will be blocked. |
| 6 | Post IOT for Incomplete Entries after n days |  | When n days are over, an IOT is posted to CRM reg. incomplete entries |
| 7 | Hide Batch Details in LOV |  | When enabled, some of the batch details - rate, mrp and expiry - are hidden from the user |
| 8 | Allow to edit the quotation when opening from bulk order |  | When enabled, the quotation that is opened from bulk order screen will be editable |
| 9 | Enable Force Password change for the users |  | If this option is enabled, it will ask for the password change for the users in first login. If this option is disabled, not ask for the password change for the users |
| 10 | Use online GST Portal for GST No. Validations |  | When GST number is validated in masters, an online api will be used to verify the taxpayer's name and registration type. This requires TRAC to work. |
| 11 | Purchase Order Approval Required in Whatsnow |  | Marked --> New Purchase Order will be converted into Purchase after the User Approval from whatsNow.Old Purchase Order will not be listed in WhatsNow Unmarked--> Purchase Order ... |
| 12 | Allow the currently logged in user to modify when remarks for modify option is enabled |  | Marked --> Logged in user will be allowed to modify with remarks Unmarked--> Only SUPERUSER will be allowed to modify |
| 13 | Load only the default tax in Freight tax selection |  | When enabled, it will load only the default tax in freight tax selection LOV and the user cant select other taxes |
| 14 | Discount/Rate Approval in Whatsnow |  | Marked --> If Maximum Discount from Product Master has been Existed in Earnsmart or If the Rate has been Changed in Earnsmart then the Sales Order Will be Moved to approval Unma... |
| 15 | Generate Unique Transaction Wise Prefix |  | Generate transaction wise prefix if configured for transaction in HQ |
| 16 | Custom Export format for Sales Orders |  | When right-clicking to export for sales orders, there will be an option to configure and export the order in custom format |
| 17 | Display Product Alias Code / EDMS Code in Status Bar in transaction screens |  | When enabled, the Alias Code / EDMS Code of the product in the row will be displayed in the status bar when viewing the following transactions: - Sales Bill - Sales Return - Pur... |
| 18 | OTP Required for Redeeming Loyalty for Customer |  | When enabled, an OTP will be sent when trying to redeem a loyalty for a customer |
| 19 | Enable Custom Masters |  | Marked --> Masters open in Custom Master Framework. Unmarked--> Masters open in default Master forms. |
| 20 | Advance Search in Customized LOV Screen |  |  |
| 21 | Increase the display width of the Customer Selection LOV |  |  |
| 22 | Show MFR Name in Item LOV |  |  |
| 23 | Allow User to export with Password |  | When enabled, Will get user input for exporting to excel with password |
| 24 | Block Application Exit when having Offline Stock and Incomplete entries |  | When enabled,Application Exit will be blocked when having Offline Stock and Incomplete Entries. |
| 25 | Allow to Modify Customer-Branch wise Rate Setting Eventhough HQ Customer |  | This optoin is used to edit the customer wise rate setting for the HQ integrated customers |
| 26 | Allow Add-Change transactions after Year Begin |  | It is used to add or modify the transaction after done the year end. |
| 27 | Manufacturer Wise Day End |  |  |
| 28 | Godown Wise Billing |  |  |
| 29 | Allow Ledger Posting for Sales DC |  | This option is used to post the ledger for sales dc.It is posted in DC sales A/c and Pending DC A/c ledgers |
| 30 | Allow to Create Groups For HQ |  | In user security,it is allowed to create the groups in HQ connected customers |
| 31 | Allow Change Company in all Masters |  | It will show the list of companies in all the master to create and view the masters from any of the company |
| 32 | Allow AccountsEasy Multi Database Maintenance |  |  |
| 33 | Enable the Backup Alerts warning [2 days by default] |  |  |
| 34 | Don`t Load incomplete entries by default |  | It is not loaded the incomplete entries when we logged in to the company |
| 35 | Alias code instead of Pack in Product LOV |  | This option is used to show the alias code instead of Pack in product LOV in all the transaction |
| 36 | Allow to change Customer Credit Days in customer master |  | It is used to edit the customer credit days in customer master |
| 37 | Validate central server (HQ) date to login |  | Marked --> For Hq environment if the hq date and the outlet date varies then login will not allowed Unmarked--> Won`t check for the HQ date for the login validations |
| 38 | Allow back dated entries based on the option `No of days to allow back dated entries` |  | Marked --> the option `No of days to allow back dated entries` will be validated Unmarked--> option value in `No of days to allow back dated entries` will not be validated |
| 39 | No of days to allow back dated entries | number | Based on the days set in this ,the transactions from the previous dated will be allowed to modify |
| 40 | Minimum invoice amount for eWay Bill generation | number | Amount set here will determine the minimum Invoice Amount needed in order for e-Way bill generation for the same invoice in Load Truck Details Screen |
| 41 | Export Invoices via Server |  | Marked --> Invoices that are Exported / Emailed will be done by the server. Unmarked--> Invoices are Exported locally and sent to the server system. Enable this option if you ar... |
| 42 | Allow to change Customer Credit Limit in customer master |  | It is used to edit the customer credit Limit in customer master |
| 43 | Day End Process Required |  | If required day end in the daily basis,this option is used. |
| 44 | Month End Process Required |  |  |
| 45 | Automatic Client Backup Required |  |  |
| 46 | Allow Decimal Qty For All Trasaction |  | This option is allowed to enter the decimal qty in all the transaction |
| 47 | Remarks for Modify (Re-Authenticate for Modify & Delete) |  | For any kind of Modification & Deletion, it will prompt Password & remarks for each transaction. |
| 48 | Hide Disabled Menus |  |  |
| 49 | Show Transaction ID |  | It is showing the transaction id while saving the transaction |
| 50 | Mfr Wise Billing-CN-DN-Outstand Reports |  |  |
| 51 | Dont Load Bills Automatically in Route Note |  |  |
| 52 | Doctor Wise Report |  |  |
| 53 | Decimal for Transaction | number |  |
| 54 | No. of days to keep Exit Backups | number | Backups that are older than the number of days that is specified will be deleted automatically. Leave it as 0 to keep backups forever. Minimum is 7 days of backups are always kept. |
| 55 | Force backup if the last backup was taken before N days | number | No of days entered will be taken for forcing the software to take backup ,where 0 will not be validated |
| 56 | Changing MRP in WhatsNow Price Update |  | Enable Option to change the MRP also in Price Update |
| 57 | Transporter GSTIN / Truck Number Mandatory in Truck Load |  | Enable to make Transporter GSTIN / Truck Number Mandatory in Truck Load |
| 58 | Don`t include sales return to check the customer credit or the outstand validation |  | If this option is enabled, then in the customer credit limit will get only outstand excluding of the returns |
| 59 | Sales Order expire after N Days | number | After the number of days set in this configuration, Sales Orders will be marked as expired. If the setting is 0 [default], then this validation is not done. |
| 60 | Purchase Order expire after N Days | number | After the number of days set in this configuration, Purchase Orders will be marked as expired. If the setting is 0 [default], then this validation is not done. |
| 61 | Minimum distance for e-Way bill JSON generation | number | Distance set here will determine the minimum Distance needed in order for e-Way bill generation in Load Truck Details Screen |
| 62 | Need to show Purchase No and Purchase date in Vat return Annexures |  | In Vat generator, Purchase return Annexures if want to show the purchase No and purchase date instead of invoice no and invoice date,can use this configuration.If you click the ... |
| 63 | Saves the exported excel automatically without prompting for name |  | Marked --> saves the excel automatically in the Email folder unmarked--> Prompts for a name and location to save the excel |
| 64 | Enable advanced search feature in LOV |  | Marked --> Much advanced search has enabled so that the part of the name is enough to search unmarked--> Allows to search and brings the result if the starting part of the item ... |
| 65 | Show only the active product in product master |  | Marked -->Shows only the active product in the product master unmarked-->Shows only the active product in the product master |
| 66 | Don't allow spl characters in Customer,Supplier and Purchase invoice number |  | If enable this configuration special characters will not allow in customer,supplier name and purchase invoice number |
| 67 | Allow only Invoice wise Purchase Return (Related to Tamilnadu & Karnataka VAT process) |  | If enable this configuration purchase return will be allowed invoice wise only |
| 68 | Print Profile Backup for every N days while taking backup in Server(Set as default Profile only) | number |  |
| 69 | Index Process for every N days while taking backup in Server | number |  |
| 70 | CheckDB Process for every N days while taking backup in Server | number |  |
| 71 | Sync AccountsEasy Outstanding data in Application database |  | AccountsEasy Outstanding/Collection data alone will be sync from AccountsEasy database to Application database incrementally. That same can be availed in HQ. Please note that it... |
| 72 | Allow to Add/Edit the Child Company Masters(Customer,Supplier,..) |  | It is used to create the master in child company if the merge company accounts options used |
| 73 | Address details must in customer master |  | Marked --> Customer address, city, district and pincode must while creating a new customer. Unmarked--> Customer address, city, district and pincode not mandatory while creating... |
| 74 | Access POS services [WhatsNow, GoAct] remotely without port forward |  | Marked --> Allowed to Access POS services [WhatsNow, GoAct] remotely without port forward. Unmarked--> Access POS services [WhatsNow, GoAct] with port forward only. |
| 75 | NetTrade Services should be running to open Application |  | Marked --> Application will be launched only if NetTrade service is running. Marked --> Application will be launched even if NetTrade service is not running. |
| 76 | Allow to modify the SalesMan / Rep credit limit |  | Marked --> Allows the user to modify the credit limit of the rep in the master and in the billing unmarked-->Donot allow the user to modify the credit limit of the rep in the ma... |
| 77 | Calculate Rep credit limit validation based on Sales transaction |  | Marked --> Outstanding amount of rep will be calculated based on the actual transaction made against that Sales unmarked-->Outstanding amount of rep will be calculated based on ... |
| 78 | Load the last bill rep automatically in billing |  | Marked --> Loads the last billed rep automatically in the sales bill unmarked-->Loads the rep mapped with the customer |
| 79 | Use the Mfr loaded while opening the bill for all the bills made in the MFR wise billing |  | Marked --> Will not prompt for the Mfr selection after completing each and every bill in the mfr wise billing unmarked-->Will not prompt for the Mfr selection after completing e... |
| 80 | Allow to modify claim date in Coupon claim entry |  | Marked --> Allow to modify claim date in Coupon claim entry unmarked--> Will not Allow to modify claim date in Coupon claim entry |
| 81 | GST Item mapping based on HSN Code ? (Enable for HSN wise (or) Disable for Item wise) |  | Marked --> GST mapping will work based on HSN code specification unmarked--> GST mapping will work based on item selection |
| 82 | Calculate tax for freight |  | Based on the option chosen gst for the freight amount is calculated |
| 83 | Dont select Godown for each bill in Godown Wise Billing |  | Marked --> Will not prompt for the Godown selection after completing each and every bill in the Godown wise billing Unmarked--> Will prompt for the Godown selection after comple... |

## Billing (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Credit Limit / Credit Days Approval required from HQ |  | When enabled, an approval from HQ would be needed when trying to convert an order to a bill for customer whose credit limit is exceeded |
| 2 | Order Wise approval required for order conversion |  | If this option is enabled, Order Wise approval will be required from HQ for order conversion if Credit Limit or Credit Days has been exceeded. |
| 3 | Block billing if offline stock exists for N days | number | When enabled, billing will be block if the oldest offline stock has been available for the given number of days or more |
| 4 | GST E-Invoice Generation |  |  |
| 5 | GST E-Invoice Auto Upload |  | When enabled, GST E-Invoice would be generated and automatically uploaded when new bills are saved |
| 6 | Restrict printing unless E-Invoice IRN is generated successfully |  |  |
| 7 | Use Manual order number in billing (not recommended if Order conversion is used) |  | Marked --> Order number can be manually entered in billing (not recommended if Order conversion is used. This will be overwritten by the sales order number) Unmarked--> Order nu... |
| 8 | Send Multi attachment Excel,CSV and PDF in Sales Bill via mail |  |  |
| 9 | OTP Required for Making Credit Bill |  | When enabled, an OTP will be sent when trying to make a credit bill for a customer. TrueAlerts installation is needed for this to work. |
| 10 | Show Rate Change in Colour Based on |  | By enabling the Option Show Rate Change in Colour based on last SaleRate/Product |
| 11 | Allow to adjust Debit Note in Bill |  | When enabled, can adjust Debit Note while save bill |
| 12 | Validate Narcotic License Expiry Date in billing |  | If Enabled, Will not allow to make bill for Narcotic License expired Customers |
| 13 | Calculate qty automatically from volume per unit |  | Marked --> Calculate qty automatically from volume per unit |
| 14 | Allow to Generate E-invoice from Bill Screen[View Mode] |  | If Enabled, Will allow to generate E-invoice from bill screen in View mode. |
| 15 | Consider DE Invoice Number as Transaction Prefix in Bulk Sales Invoice Import |  | If Enabled, DE Invoice Number will be considered as Transaction Prefix in Bulk Sales Invoice Import |
| 16 | Validate all cases before posting all bills in Bulk Sales Invoice Import |  | If Enabled, all cases will be validated for all invoice in Bulk Sales Invoice Import before posting |
| 17 | Customer Validation before Importing Bulk Sales invoice import |  | When enabled, Bulk Sales invoice import will be not happens for any of the bills until the proper customer name is available in providing Excel sheet. |
| 18 | Maximum Bill Amount per Sales Bill/Order | number | Maximum Bill amount allowed per Sales Bill/Order. |
| 19 | Block Billing when Customer Details are Invalid for E-Invoicing |  | When enabled, during billing, when custoemr is selected, if the customer details (like e-mail) are invalid, then billing would be blocked until the proper details are updated in... |
| 20 | Block billing if HSN code of the product is of invalid length |  | When enabled, the billing off products whose HSN code is invalid, will not be allowed. Length is specified in "Hsn Code Length Valid from" option. |
| 21 | Send mail in GOFRUGAL(GFT) format while Saving Bill |  | When enabled,Will send mail/Export in GOFRUGAL(GFT) Format while saving Bill and the option "Send custom invoice export csv file in email to customer on saving the bill" will be... |
| 22 | Tax Area based on Delivery Address GSTIN |  | When enabled,Delivery address will be asked after customer selection in billing Screen and tax Will be calculated based on Delivery Address GSTIN. |
| 23 | Include TCS Amt in Bill Amount |  | If this option is enabled, TCS Amount will be added in Overall Bill amount. If this option is disabled, TCS Amount will not be included in the Bill Amount |
| 24 | Inclusive mode rate for inclusive items in modify mode (F5) |  | When modifying an item's rate using F5 directly, if it is an inclusive item, then the inclusive rate will be re-calculated. |
| 25 | Fetch batch based on MRP in Bulk Sales Invoice Import |  | If Enabled,Batch fetched based on MRP given in importing File for Bulk Sales Invoice Import |
| 26 | Restrict Bill View for User |  | When enabled, the user will not be allowed to view previously made sales bills |
| 27 | Choose rate from previous rate only |  | When enabled, rate editing will not be allowed in sales bill. Instead, rate will be allowed to select from either default rate or previous rate given for that customer |
| 28 | Send bill as PDF link to customer via SMS |  | When enabled, customers getting SMS regarding the bill via alerts will also get a link to download the PDF |
| 29 | Allow to modify Bulk Sales invoice Imported Bill |  | If this option is enabled, Allow user to modify the Bulk Sales Invoice imported Bill. If this option is disabled, Will not allow to modify the Bulk Sales Invoice imported Bill |
| 30 | Require inventory maintain for Sales Invoice Import |  | Enabled -> Atleast one batch should contain required stock for the product to be imported Disabled -> New batch will be created regardless of the stock available during import. |
| 31 | Display GSTIN input box in Sales Bill |  | In Sales Bill screen, if the selected party does not have a valid GST number, an input box will pop-up. This option can be disabled to disable the pop-up input box. |
| 32 | Smart Card must for loyalty process |  |  |
| 33 | Maintain SW serial as Second Account Sales |  | Marked --> The serial code SW will be posted as Second Account Sales. |
| 34 | Show Batches purchased upto bill date in billing and transfer out |  | Marked --> Only the batches purchased till the bill date will be loaded in billing and transfer out |
| 35 | Allow billing for newly created cutomers from OrderEasy |  | When disabled, billing will be disabled by default for customers created via OrderEasy |
| 36 | Product Assembly Kit Wise Sales |  |  |
| 37 | Sales Rate from Sales Order |  |  |
| 38 | Modify / Set DELETE Bill for CASH bill alone |  |  |
| 39 | Free Qty from Sales Order |  |  |
| 40 | Allow Delete Sales Bill |  |  |
| 41 | Free Stock Validation from Qty |  |  |
| 42 | Auto Offer Details Load For Product in Edit Mode |  |  |
| 43 | Maximum number of due bills for a customer mapped to a particular MFR in MFR Wise Billing (Max: 10) | number | The value set in this option is the minimun number of bills to be made for each rep in a day before taking print. |
| 44 | Allow previous dated Sales Bill |  | Marked --> Allowed to enter Sales Bill when transactions exist for current date. Unmarked--> Not allowed to enter Sales Bill when transactions exist for current date. |
| 45 | Days for allow Modify-Delete | number |  |
| 46 | Min. Bill Value for disc. | number |  |
| 47 | Modify - Delete Bill Despatched |  |  |
| 48 | Don`t allow customer to bill if DL date is expired |  | Marked --> Will not allows the customer to bill if the DL date is expired unmarked-->allows the customer to bill if the DL date is expired |
| 49 | Pick qty automatically for barcode scanning |  | Marked --> Picks the qty as given in the option (if zero is given then it will take 1 as qty) automatically in the billing if the barcode is scanned unmarked--> need to add the ... |
| 50 | No of qty to pick on scanning barcode | number | The value set in this option is qty which will be selected and billed on scanning the barcode |
| 51 | Amount to verify for State code must in GST billing | number | The value set in this option is the amount to verify for state must in gst billing |
| 52 | Amount to verify for PAN/Aadhar must in GST billing | number | The value set in this option is the amount to verify for PAN/Aadhar in gst billing |
| 53 | Dont allow to bill if customer dont have reqired containers |  | Marked --> Will not allow to do bill for customer if he don't have required containers for the product |
| 54 | Cash Or Credit Option For Bill |  |  |
| 55 | Default Bill Type |  |  |
| 56 | From Customer Master |  |  |
| 57 | Date Changeable |  |  |
| 58 | Allow Modify bill |  |  |
| 59 | Modify Previous Dated Bill |  |  |
| 60 | Delete Previous Dated Bill |  |  |
| 61 | Modify the Bill Already Printed |  |  |
| 62 | Delete the Bill Already Printed |  |  |
| 63 | Re-Use Cancelled bill number |  |  |
| 64 | Show Outstand in Billing |  |  |
| 65 | Remarks in All bills |  |  |
| 66 | Show Profit In Billing |  |  |
| 67 | DC. Auto Select |  |  |
| 68 | Party Name Change in DC added Bill |  |  |
| 69 | No. of line accept while Billing | number |  |
| 70 | Show outstanding in bill exclusive of sales return and credit note |  | Marked --> Outstanding will be shown exclusive of sales return and credit note (only receivables ) unmarked-->Shows the actual outstanding inclusive of sales return and credit note |
| 71 | Send custom invoice export csv file in email to customer on saving the bill |  | Marked --> The invoice will be exported in the csv format and will be sent to the customer email address unmarked-->The invoice wont be exported and sent as mail |
| 72 | Allow to convert the item having only free qty in SO to Sales |  | Marked --> Allow to convert the item having only free qty in SO to Sales using Ctrl+P in bill and in Bulk Pending order conversion screen. Unmarked --> Item having only free qty... |
| 73 | Minimum Bill Value | number |  |
| 74 | Don`t clear the area filter on saving the bill |  | Marked --> If the option `Area LOV for customer filter` is enabled then the area selected for the first time will be retained untill the sales bill screen is closed unmarked-->I... |
| 75 | Billed Doctor |  |  |
| 76 | Default User |  |  |
| 77 | Default LR Date |  |  |
| 78 | Take Excise Duty only From Master Not From Pur For Disc Calc |  |  |
| 79 | Bill Checked by |  |  |
| 80 | Tele Phone Order |  |  |
| 81 | DB Note. Auto Select |  |  |
| 82 | Show Rate Change in Colour |  |  |
| 83 | Area LOV for Customer Filter |  |  |
| 84 | Allow Other Batch also while converting PO to Bill |  |  |
| 85 | Auto Load Rep. LOV |  |  |
| 86 | DC Conversion |  |  |

## Common Settings (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Round Off To | number |  |
| 2 | Dont allow if expiry is within for Sale day(s) | number |  |
| 3 | Warn if expiry is within for Sale | number |  |
| 4 | Memo Maintain |  |  |
| 5 | Sh.Name in Billing |  |  |
| 6 | Print Memo while Bill Printing |  |  |
| 7 | Take Billing Product Name From SOT |  |  |
| 8 | Show Partial pending Order |  |  |
| 9 | Show Quotation in Billing |  |  |
| 10 | Warning for item Min Margin |  |  |
| 11 | Do not allow Any Disc |  |  |
| 12 | Verify Allow-Crdays-CrLimit-Duedays in Multi Billing |  |  |
| 13 | Modify - Delete After Pickslip Printed |  |  |
| 14 | Invoice through Sales Order Only |  |  |
| 15 | Tax wise Bill |  |  |
| 16 | Allow Cash bill even credit limit -days exceeded |  |  |
| 17 | Total Qty in Promas SPack |  |  |
| 18 | Billing on NSR |  |  |
| 19 | Frieght Per Case |  |  |
| 20 | Show Replacement Value |  |  |
| 21 | Show Mfr Date in Batch LOV |  |  |
| 22 | Rate from Pending Order (For HQ Customers) |  |  |
| 23 | Discount applied in Goodsvalue |  |  |
| 24 | Allow to enter Coin Adjustment |  |  |
| 25 | Allow to Edit Qty (Ctrl+I) More-Less than Current Stock |  |  |
| 26 | Confirmation for Save Bill |  |  |
| 27 | Show Batch Window |  |  |
| 28 | For Existing items also |  |  |
| 29 | Round Off for Coin adjustment (Y-N) |  |  |
| 30 | Round Off for Coin adjustment |  |  |
| 31 | Don`t remove checked by and packed by on sales bill modification |  | Marked --> Will not remove the checked by and packed by details of a bill on modifying the bill Unmarked--> Will remove the checked by and packed by details of a bill on modifyi... |
| 32 | Increase Rate(%) for all Items In Bill. |  |  |
| 33 | Increase Rate Based On |  |  |
| 34 | Item wise Increase Rate % |  |  |
| 35 | Item wise Net Rate Billing |  |  |
| 36 | % Discount on within | number |  |
| 37 | days | number |  |
| 38 | % Discount on within | number |  |
| 39 | days | number |  |
| 40 | Do Not allow Cash and Special Discount in billing |  | Marked-->You are allowed to enter only special discounts |
| 41 | Required Pdisc % instead of Pdisc per litre in Bill & SO |  | When enabled, Product discount perc loaded instead of product discount per litre in Sales & SO |
| 42 | Allow to enter disc % more than disc given in customer master |  | By enabling the Option, cash discount % in billing can allowed to enter more than discount given in customer master. This is not applicable for SUPERUSER. |
| 43 | Sales Order to Bill conversion through Stock Pick App |  | If this option is enabled, Allows Sales Order to Bill conversion after the Stock has been picked from Stock Pick App. |

## Bill Print Setting (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Print item |  |  |
| 2 | Print Outstanding |  |  |
| 3 | Print Debit Note |  |  |
| 4 | print |  |  |
| 5 | Copy Bill |  |  |
| 6 | Print Dc.No.Wise |  |  |
| 7 | Print Separate line for free item |  |  |
| 8 | print paper |  |  |
| 9 | Lines space between the Product details in Bill Printing (Preprint Only) | number |  |
| 10 | No of Copy to Print | number |  |
| 11 | Hide Print Option While Save New BIll |  |  |
| 12 | Hide Print Option While Modify |  |  |
| 13 | tax in print |  |  |
| 14 | Prod.Filter |  |  |
| 15 | Minimum bills to be made per day for each rep before printing | number | The value set in this option is the minimun number of bills to be made for each rep in a day before taking print. |
| 16 | Need to set limitations for bill printing ? |  | Enabling the option will limit the bill printing copy based on the limit set with Maximum limit setting |
| 17 | Maximum no.of copy limitation for printing the Bills and DC | number | Bill printing will not be allowed for more than the time which is set as maximum limit here. This limitationn setting will work only when [Need to set limitations for bill print... |
| 18 | Keep Default Option is -Don`t Print- in Sales Bill Print Only |  |  |
| 19 | Disable PrintPreview |  |  |
| 20 | Keep Default Option is -Don`t Print- in Bill Print |  |  |
| 21 | Don`t Print Expiry Item in Bill Printout |  |  |
| 22 | Don`t Allow Previous Date Bill Print |  |  |
| 23 | Don`t Allow Bill Print |  |  |
| 24 | Don`t Allow the Bill Print Again |  |  |
| 25 | Print Discount Bill as `Cash Bill` |  |  |
| 26 | Auto Bil Print in Auto Raised Bill From EARNSmart |  |  |

## Bill Offer Settings (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Bill Offer Details |  |  |
| 2 | Rate Get in Price Master |  |  |
| 3 | Rate Get in Pack Wise Rate |  |  |
| 4 | Area Wise Sales Rate |  |  |
| 5 | Calculate product discount on more than half of the offer qty reach |  | Marked --> If half or more of the product offer range is reached and below the offer range then instead of free qty the corresponding product discount will be automatically calc... |
| 6 | Allow to edit HQ scheme in billing |  | Marked --> Allow to edit auto loaded HQ scheme in billing Unmarked--> Dont Allow to edit auto loaded HQ scheme in billing |
| 7 | Rate Get in Price Policy |  |  |
| 8 | Maintanance of Offer Rate Or Offer % Rate |  |  |
| 9 | Maintain Offer Order Wise |  |  |
| 10 | Sales Rate Calculated By OFFER % Wise |  |  |
| 11 | Customer Wise Rate Setting | number |  |
| 12 | Customer Wise Rate Setting |  |  |
| 13 | Grade Rate | number |  |
| 14 | Grade Rate |  |  |
| 15 | Sales Rate Calculate By OFFER RATE | number |  |
| 16 | Sales Rate Calculate By OFFER RATE |  |  |
| 17 | Sales Rate Calculated By OFFER % Wise | number |  |
| 18 | Allow to Change Grade in Billing |  |  |
| 19 | Show Item wise Grade Rates in Billing |  |  |
| 20 | Update Customer Wise Rate from Billing |  |  |
| 21 | Cash Disc.% Pickup from Discount Master |  |  |
| 22 | Dont allow to edit the discount loaded from Customer wise rate setting |  | Enabling this option will restrict the editing of product / cash / special discount in sales bill that are loaded from Customer wise rate setting. This will only work when Item ... |
| 23 | Allow Selling Rate less than Purchase Rate in Pack Wise Rate Setting |  | If this option is enabled, Allow Selling Rate less than Purchase Rate in Pack Wise Rate Setting. If this option is disabled,Will not allow Selling Rate less than Purchase Rate i... |
| 24 | Dont allow billing without price master details |  |  |
| 25 | Allow Customer Category from HQ in Offer Management |  | If Enabled, Will fetch Customer category from Customer Attributes from HQ and this will be applied while billing/Order. If Disabled, Will fetch Customer Category from DE and thi... |
| 26 | Load Rate from Flat Offer |  | When enabled,Sales Rate will be loaded based on the Qty range given in Flat Offer. This option will be disabled When Options-->Sales-->Item Wise Option-->Batch Auto Selection en... |

## Billing Rate Setting (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Change Offer Rate from Offer List only |  |  |
| 2 | Display Purchase Rate |  |  |
| 3 | Cash. - Spl. Disc. Window |  |  |
| 4 | Billing on MRP |  |  |
| 5 | Deduct % on MRP: | number |  |
| 6 | Auto Load Sales History |  |  |
| 7 | Allow to change |  |  |
| 8 | Control On Min Margin |  |  |
| 9 | Below Purchase Rate |  |  |
| 10 | Below Selling Rate |  |  |
| 11 | View Previous Rates |  |  |
| 12 | Previous Year also |  |  |
| 13 | Allow Sales Rate > MRP |  |  |
| 14 | Allow PDisc For Sales Rate Less Than Costrate |  |  |
| 15 | Use previously set Rate & Discount in Customer-wise Rate Setting |  | Marked --> Rate & Discount that was set for the last customer will be loaded when setting the rate for a new customer in Customer-wise Rate Setting menu. Unmarked--> The default... |
| 16 | Enable Tender in billing Screen |  |  |
| 17 | Show Rate History upto last 2 years |  | If Enabled, Will Show Rate history upto past 2 years |
| 18 | Calculate sales rate inclusive of discount |  | Marked --> Sales rate will be calculated inclusive of discount. Unmarked--> Sales rate will be calculated exclusive of discount. Note: This will work for items with incusive tax... |

## Bill Serial Options (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Billing Serial Code to be |  |  |
| 2 | Type Serial Code | number |  |
| 3 | Book Serial Number Required |  |  |
| 4 | No.Of Invoices Per Book | number |  |
| 5 | Separate Book Nos For Each Serial |  |  |
| 6 | Multi Serial Code Selection |  |  |

## Invoice Type wise Profile Setting (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Showin Batch Lov Also |  |  |
| 2 | FrmBillPrintOption | number |  |
| 3 | Tax Invoice | number |  |
| 4 | CST Invoice | number |  |
| 5 | The Profit Will be CalClulated by |  |  |
| 6 | Manual Calculation |  |  |
| 7 | Purchase calculation |  |  |
| 8 | Sales calculation |  |  |
| 9 | Divided by |  |  |
| 10 | Show in Billing Profit Screen |  |  |
| 11 | Inculde Freight For Cost Calculation |  |  |
| 12 | Max Disc % in Bill | number |  |
| 13 | Min. Margin % | number |  |
| 14 | Product Master |  |  |
| 15 | Enable Sales For Last month |  |  |
| 16 | Calculate Sales For Last Month | number |  |
| 17 | Calculate Sales Return For Last Month |  | When enabled,Will Show Profit window by default. |

## Item Wise Option (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow Duplicate Item in Billing On Confirmation |  |  |
| 2 | Allow paste functionality in Category LOV(Keyboard ShortCut) |  | When enabled,Allow paste functionality in Category LOV(Keyboard ShortCut). |
| 3 | Change rate in the sales bill using desired pack selection and apply on selected pack |  | Marked --> In the sales bill there will be pop with the rate and the packing ,based on the rate and the packing chosen in the pop the rate for the selected pack will be calculat... |
| 4 | Show packing window in Auto Batch Selection Mode |  | When enabled, the packing window will be displayed during auto batch selection mode. This option is only effective when both "Unit Pack" and "Batch Auto Selection" options are e... |
| 5 | Pick the qty from the batch which has the sufficient qty first (in order conversion) |  | Marked --> In the sales order conversion the batch with the sufficient qty will be chosen first else the other batches will be picked Unmarked --> The batch selection will be ba... |
| 6 | Item wise remarks in bills |  | When enabled, user must input remarks for each item entered in sales bill and purchase entry. |
| 7 | Rate based on MFR - Cat Mapping in customer master for MFR Wise Billing |  | When enabled, discounts are based on mapping between MFR and category in customer master. This applies only for MFR Wise billing |
| 8 | Use Item Query LOV (Category LOV) in bills |  | When enabled, the LOV for selecting products in bill will have searchable columns with the mapped categories. |
| 9 | Force dont allow discount for product without any confirmation |  | Marked --> Will not ask for a prompt for saving the non discount product with the billwise discount.i.e,It will directly nullify the discount on the product without asking for a... |
| 10 | Change Tax Type |  |  |
| 11 | Batch Auto Selection |  |  |
| 12 | stock flow |  |  |
| 13 | Free Qty Auto Selection |  |  |
| 14 | Free Validation |  |  |
| 15 | Show Products if QTY>0 |  |  |
| 16 | Allow Replacements In Billing |  |  |
| 17 | Allow Zero Stock Billing |  |  |
| 18 | Pending Order |  |  |
| 19 | Show Item |  |  |
| 20 | Item Wise Discount |  |  |
| 21 | Allow Product Discount |  |  |
| 22 | Round Off Qty |  |  |
| 23 | Drug Name wise Search |  |  |
| 24 | Allow Same Product |  |  |
| 25 | Cur.Stock display as QTY+FREE |  |  |
| 26 | Show Products if QTY>0 for Quotation |  | Marked --> Only products with quantity > 0 will be shown in quotation Unmarked--> All products will be shown in quotation |
| 27 | Packing Auto Selection |  | Marked --> Load the sales packing automatically in billing. Unmarked --> Packing have to be selected every time. |
| 28 | Alias Name wise Search |  |  |
| 29 | High alert drugs should be sold to cheque customers alone |  | Marked --> allows to sell the high alert drug only to the Cheque customers unmarked-->Allows to sell high alert drugs to all kind of customers |
| 30 | Allow item wise delete (Sales screen) |  | Marked --> Allows to do item wise delete in the sales bill unmarked--> Will not allow to delete item wise in the sales bill |

## Proforma setting (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow to enter Freight Amount in Quotation/Sales Order |  | If Enabled, Allow to enter freight Amount in Quotation/Sales Order Screen |
| 2 | Allow Customer Category Rate setting[Customer Category Master-Sales Rate Increase Percentage] in Quotation/Sales Order |  |  |
| 3 | Show Outstand in Bulk Pending Order |  | When enabled, Will display Outstanding column in Bulk pending order |
| 4 | Show pending order date range in Bulk Pending Order screen |  | Show date of pending orders |
| 5 | Allow to convert multiple sales orders as single bill |  | Marked --> Multiple sales orders can be converted as a single bill in sales bill and bulk order conversion. Unmarked--> Only one sales order can be converted to bill at a time. |
| 6 | Maximum number of items in each bill when converting sales order to bill | number | When converting a sales order to sales bill, the specified value will be the maximum number of items in each bill. If the value exceeds the items in the order, new will bill be ... |
| 7 | Allow to convert Order to Bill within Same month |  | When enabled,Allow to convert Order to Bill within Same month |
| 8 | Allow to edit Free QTY in Quotation / Sales Order screen |  | Enable to allow editing of Free QTY for products in Quotation / Sales Order screen |
| 9 | Post to Short Fall from Bulk Pending Order Conversion |  | Enable to see entries in Stock Short Fall report (ID: 893) when performing Bulk Pending Order Conversion and stock is insufficient for products. |
| 10 | Lock stock on proforma invoice |  |  |
| 11 | Un-lock stock if not billed within days | number |  |
| 12 | Update Duedate when Hundi Print |  |  |
| 13 | Due Date calculated given days from LR Date | number |  |
| 14 | Print interest % in Hundi | number |  |
| 15 | Hundi Retaire | number |  |
| 16 | Use Multiple Printer | number |  |
| 17 | Server IP Address | number |  |
| 18 | Domain Name | number |  |

## Sale Return (Sales)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Hide Adjust Window in Sales Return and Credit Note |  |  |
| 2 | Hide Coiange Window |  |  |
| 3 | Lock New Batch Creation for Sales Return |  |  |
| 4 | Batch window from sales |  |  |
| 5 | OffLine Stock Updation for Sales Return |  |  |
| 6 | Change Tax For Sales Return Only |  |  |
| 7 | Change Tax For Expiry/Damage Return Only |  |  |
| 8 | Default Sales Tax Code From Product Master |  |  |
| 9 | Auto Rate Diff In sales Ret |  |  |
| 10 | Offer Auto Adjustment |  |  |
| 11 | Don`t Allow Replacment if Amt.diff having > | number |  |
| 12 | Deduct the % from MRP for Expiry Return Items | number |  |
| 13 | It is Vary on Bill by bill |  |  |
| 14 | Dont allow if expiry is within for day(s) | number |  |
| 15 | Dont allow Tax if sales made morethan day(s) | number |  |
| 16 | Allow -Pending- SR adjustment in sales billing |  |  |
| 17 | Allow only Invoice wise Sales Return |  |  |
| 18 | SR-PR to be Post in CR-DR Account While Raise from Auto CR-DR Note |  |  |
| 19 | MRP editable in expiry-damage entry |  |  |
| 20 | Treat Free as Qty |  |  |
| 21 | ExpiryManagement Calculate On |  |  |
| 22 | Dont allow expired items is Max Days | number |  |
| 23 | Set Rate as ZERO for expired items is Max Days | number |  |
| 24 | Dont allow Sales Return if sales made in Max days | number |  |
| 25 | For Cash Bill customer Ledger to be posted in Cash Account |  |  |
| 26 | Hide the print option for SR and PR |  |  |
| 27 | Don`t allow to enter other transaction except SR |  |  |
| 28 | Default focus on -Pending- while save SR - PR |  |  |
| 29 | Batch Window from Sales in EM |  |  |
| 30 | Don`t allow the print again for SR and PR |  |  |
| 31 | Allow tax calculation for freight in Sales return |  | Marked --> Will calculate the tax for the freight amount in the sales return based on the option "calculate tax for freight" unmarked-->Will not calculate tax for the freight am... |
| 32 | Allow to enter sales reference number for SR Expiry Return |  | If enabled this option user can enter sales refernece number for SR Expiry return in the case of sales return without batch window |
| 33 | Allow Sales Return to be adjusted |  |  |
| 34 | Allow Modify SR /PR Bill |  |  |
| 35 | Allow Delete SR /PR Bill |  |  |
| 36 | Dont show batch window for Expiry in sales return |  | If marked this option batch window will not come for expiry return so can able to do expiry return without particular sales |
| 37 | Set default tax As ZERO percent in Expiry Returns |  |  |
| 38 | Revert the FREE based on sales FREE |  |  |
| 39 | Set Default ZERO Tax expired items is Max Days | number |  |
| 40 | Sales Return Rate Calculate Base on Product master packing |  |  |
| 41 | Non Moving Products | number |  |
| 42 | Allow Rate Change in Sales Return |  |  |
| 43 | Enable manual reference number update option even the batch window from transaction is disabled |  | Marked --> Even though the batch window from the sales /purchase is disabled manual reference number update button in the sales/purchase return will be enabled. Unmarked--> Manu... |
| 44 | Post expiry return in credit note ledger |  | On Marking this option, zero tax will load in Expiry return and the account posting done as credit note |
| 45 | Load all years pending sales details in batch window from sales |  | On Marking this option, sales details of all years loaded in the batch window |
| 46 | Deduct the % from MRP for Expiry Return from tax master |  | Marked --> The rate will be calculated on the mrp with the deduction percentage given in the tax master and if it is zero then will be taken from bill mrp deduction % Unmarked--... |
| 47 | Allow only one Invoice adjustment per return |  | Marked --> Allows only one invoice to be adjusted in the returns Unmarked--> Allows only multiple invoice to be adjusted in the returns |
| 48 | Prompt for expiry returns before saving to get the type of expiry return (actual return/tax invoice) |  | Marked --> There will be a prompt that ask before saving the expiry purchase/sales return to choose between the expiry returns or the tax invoice % Unmarked--> Based on the sale... |
| 49 | Generate the expiry return in the expiry management without tax |  | Marked --> Expiry returns generated from expiry management will be generated in zero tax Unmarked--> Expiry returns generated from expiry management will be generated on the bas... |
| 50 | Allow Expiry Return |  | Control whether or not Expiry Returns should be enabled. |
| 51 | Apply discounts from Offer Management in Sales Return |  | When this option is enabled, all the discounts from offer management(scheme discount, special discount) that are applied in Sales bill will be applied to Sales Return also Note:... |
| 52 | Load Cash discount also with item discount in NetTrade Branch / Sales Return import |  | When enabled, Cash discount also loaded with item discount for each product in Branch / Sales Return while import from NetTrade |
| 53 | Required Validation for Manual reference number in Sales Return |  | This option will validate the entered manaual reference number with the sales and asking for the conformation to update the reference number. |
| 54 | Number of Days Damage Return allowed from sales date | number | This option will specify the number of days the damage return can be allowed from sales date. This will work when the return made using the batch window from sales config |
| 55 | Calculate Profit in Sales Return |  | When enabled,Will Calculate Profit in Sales return Screen for Sales Return type. |

## Picking Slip Options (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Don`t allow print again |  |  |
| 2 | Don`t Print Damage Return |  |  |
| 3 | Don`t Print Sales Return |  |  |
| 4 | Don`t Print Expiry Return |  |  |
| 5 | Print Rack Wise Separate Page |  |  |
| 6 | Process Rep. Wise Packing Slip- If Bill already Printed. |  |  |
| 7 | Print Previous Dated Report |  |  |
| 8 | Rack Wise Order |  |  |
| 9 | Godown Wise Order |  |  |
| 10 | Pack slip based on |  |  |
| 11 | Allow to take pick slip scan again |  | Mark --> Will allow to take pick slip scan in Stock Taken By and Checking and Packing Screens where invoices under the pick slip are already scanned. |
| 12 | Pack Slip Sort Based on |  | Based on the option chosen,The Sorting Order can be printed in Rep/Invno Wise PickSlip |
| 13 | Allow Area Wise selection and Product Category Wise sorting in Rep/Invoice Wise Pickslip |  | On Marking this option, Allow Area Wise selection and Product Category Wise sorting in Rep/Invoice Wise Pickslip |
| 14 | Pickslip Based on Sales pack...? |  | Mark --> Will generate PickSlip based on the Sales pack mapped in Product master. UnMark --> Will Generate PickSlip based on Report pack mapped in product master |
| 15 | Pickslip Based on Final pack...? |  | Mark --> Will generate PickSlip based on the Final pack mapped in Product master. UnMark --> Will Generate PickSlip based on Report pack mapped in product master |
| 16 | Getting Transport Details in Rep/Invoice wise Pickslip |  | By enabling the Option,it will asks for driver details in Rep/invoice wise Pickslip |
| 17 | Allow to Regenerate the Pickslip in Rep/Invoice Wise Pickslip |  | By enabling the Option,Will allow to regerate pickslip by cancelling the already generated pickslip |

## PrePrint Design (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Godown Transfer |  | When enabled, Print will be from Easyprint |
| 2 | Allow Send mail option in print Screen |  | When enabled,Send mail button is available in print Screen. When disabled,Send mail button will not be available |
| 3 | Transfer In |  | When enabled, Allows to Print Stock Transfer In in New PrePrint |
| 4 | Purchase DC |  | When enabled,Supports New Preprint for Purchase DC |
| 5 | Opening Entry,Stock Adjustment,Production Entry |  | Mark-->This option will allow to take Opening Entry,Stock Adjustment,Production Entry print in New prePrint Tool. UnMark-->This option will allow to take Opening Entry,Stock Adj... |
| 6 | Pick Slip |  | Mark-->This option will allow to take PickSlip print in New prePrint Tool |
| 7 | NewPrePrinting Tool |  |  |
| 8 | Report Printing in 80 Column Format |  |  |
| 9 | Purchase |  |  |
| 10 | Samples |  |  |
| 11 | Replacement |  |  |
| 12 | Cheque Print |  |  |
| 13 | Print By Recordset |  |  |
| 14 | PrePrint Design |  |  |
| 15 | Purchase Return |  |  |
| 16 | Sales Return |  |  |
| 17 | DC |  |  |
| 18 | Voucher |  |  |
| 19 | Estimate |  |  |
| 20 | Transfer Out |  |  |
| 21 | PO |  |  |
| 22 | Report Printing in Laser Printer |  |  |
| 23 | Report Printing Date |  |  |

## Purchase Settings (Purchase)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | ItemWise Cost Rate(Manually) |  |  |
| 2 | Sales Rate as Purchase Rate While Import from NetTrade |  |  |
| 3 | SelfLife From MfrDate |  |  |
| 4 | Must Expiry Date |  |  |
| 5 | Must MRP |  |  |
| 6 | ItemWise Vat Tax in Manually |  |  |
| 7 | Display Offer Window |  |  |
| 8 | Enable EANCODE |  |  |
| 9 | PRate from Ratemaster for Purchse Order |  |  |
| 10 | Lock Header and Footer Modification For XML received Purchase |  |  |
| 11 | Calculate Equalizer |  |  |
| 12 | Allow to Edit Expiry Date & MRP |  |  |
| 13 | Allow to Enter Excise duty Amt |  |  |
| 14 | Modify Previous Dated purchase |  |  |
| 15 | Change Purchase Tax Type |  |  |
| 16 | Delete Previous Purchase Bill |  |  |
| 17 | Allow item wise Delete |  |  |
| 18 | Auto Load Purchase History Without Modify the purchase |  |  |
| 19 | Allow Enter Gross Amount |  |  |
| 20 | Allow Hide Columns |  |  |
| 21 | Hide Purchase Rate |  |  |
| 22 | Hide Sales Rate |  |  |
| 23 | Hide MRP |  |  |
| 24 | Enable Barcode |  |  |
| 25 | Dont allow if expiry is Days | number |  |
| 26 | Item wise additional charges |  | Marked --> Need to enter item wise additional charges like Packing charge & Insurance Amt Unmarked--> Item wise additional charges like Packing charge & Insurance Amt is not req... |
| 27 | Allow Parcel Receipt without transaction details |  | Marked --> It does not show the Parcel Entries Unmarked--> Shows The parcel Entries |
| 28 | Modify Purchase Date |  |  |
| 29 | Modify Previous Purchase Bill |  |  |
| 30 | Change Sales Tax Type |  |  |
| 31 | Multi Rate Options |  |  |
| 32 | A Grade Rate Margin % | number |  |
| 33 | B Grade Rate Margin % | number |  |
| 34 | C Grade Rate Margin % | number |  |
| 35 | D Grade Rate Margin % | number |  |
| 36 | Sales Rate Margin |  |  |
| 37 | Show Outstand in purchase |  |  |
| 38 | Show Profit In Purchase |  |  |
| 39 | Re-Use Cancelled Pur Number |  |  |
| 40 | Sales Rate change all Batches in Opening stock entry |  |  |
| 41 | Display Offer Window |  |  |
| 42 | Display Purchase History in Purchase Order |  |  |
| 43 | Batch window from Purchase for Purchase Return |  |  |
| 44 | Multi Godown Stock Maintain |  |  |
| 45 | Stock Maintain |  |  |
| 46 | Each and every Batch Maintain in separate line |  |  |
| 47 | Unit Pack |  |  |
| 48 | OffLine Stock Updation for Purchase |  |  |
| 49 | Company Wise Product Filter |  |  |
| 50 | Allow Skip Rates |  |  |
| 51 | PTR and PTS With MfrDate |  |  |
| 52 | Auto Load Purchase History |  |  |
| 53 | Item Wise Discount |  |  |
| 54 | Print PTR Instead of Rack No |  |  |
| 55 | Item wise Entering Rate % on PRate for Fixing Sale Rate. |  |  |
| 56 | Maintain Batch Wise MFR |  |  |
| 57 | Check Coin Adjustment |  |  |
| 58 | Batch Expiry Days | number |  |
| 59 | No.Of Days for Payment Alert | number |  |
| 60 | Offer Maintaining |  |  |
| 61 | % From MRP for PTR | number |  |
| 62 | % From PTR for PTS | number |  |
| 63 | PO Conversion |  |  |
| 64 | Allow Coinage only upto | number | Allow Coinage only upto entered value ,where 0 will not be validated |
| 65 | Calculate due date based on Invoice date |  | Marked --> Due Date will calculate based on invoice Date(Duedate=InvoiceDate+Duedays) Unmarked--> Due Date will calculate based on purchase Date(Duedate=PurchaseDate+Duedays) |
| 66 | Number of days invoice date can be less than purchase date | number | This option will specify the maximum number of days the invoice date can be less than the purchase date |
| 67 | Load all Supplier PO in purchase during PO conversion |  | On Marking this option, a provision to load PO from all suppliers will be enabled during PO conversion.(Pressing F4 in the order conversion screen will load all PO) |
| 68 | Maximum value to allow to increase or decrease rates in purchase | number | This option will specify the maximum amount that can be increased or decreased from the actual rate of the product |
| 69 | Dont Allow to change purchase tax? (Enable for block (or) Disable for change purchase tax) |  | Marked --> Purchase tax cant be change in purchase entry unmarked--> Purchase tax can be changed in purchase entry |
| 70 | Allowed to enter/edit HSN Code from Purchase entry? (Enable for enter (or) Disable for block) |  | Marked --> HSN Code can be enter / edit from Purchase unmarked--> HSN Code Not allowed to enter / edit from Purchase |
| 71 | Per day limit for apply Reverse charge | number | The value set in this option is the per day amount limit to process reverse charge in purchase |
| 72 | Allow to enter purchase reference number for PR Expiry Return |  | If enabled this option user can enter purchase refernece number for PR Expiry return in the case of purchase return without batch window |
| 73 | Show the batches with qty > 0 in purchase return (applicable only if *Batch window for purchase return from purchase* is chosen) |  | Marked --> shows only the batches which has stocks ,for purchase return unmarked--> shows all the batches in purchase return Note:This option is applicable only if the *Batch wi... |
| 74 | Load offer dates in purchase as |  | Based on the option chosen here the offer dates for the products will be loaded |
| 75 | All Stocks Stored in Default Godown |  |  |
| 76 | Allow Delete Purchase |  |  |
| 77 | Update recent Offer |  |  |
| 78 | PO : Allow items of similar tax percentage in PO |  |  |
| 79 | Allow invoice date greater than the purchase date |  | Marked --> allows invoice date greater than pur date unmarked--> Donot allow the invoice date greater than the pur date |
| 80 | Enter Mfr date alone in purchase (skip PTR & PTS entering process) |  | Marked --> allows to enter only the mfr date unmarked-->Allows to enter PTR ,PTS and MFR date |
| 81 | Dont show batch window for Expiry in purchase return |  | If marked this option batch window will not come for expiry return so can able to do expiry return without particular purchase |
| 82 | Allow to delete the offer from the offer window in the purchase |  | Marked --> User can clear the offer from the purchase screen unmarked--> User cannot remove the offer in the offer window unless display offer window option is enabled but can u... |
| 83 | Auto generate the purchase number based on the last available purchase |  | Marked --> Will auto generate the purchase number based on the last available bill unmarked--> Will generate the purchase number based on the last made purchase |
| 84 | Check the qty mismatch between purchase and the available for each purchase |  | Marked --> Will check for the qty mismatch for each purchase at the time of saving unmarked--> Will not check for the qty mismatch |
| 85 | Customer Rate Update from Purchase Entry |  |  |
| 86 | Create New Batch In Opening Stock Entry |  |  |
| 87 | Convert Qty MRP to Pack MRP in Purchase |  |  |
| 88 | Purchase Rate From Purchase Order |  |  |
| 89 | Item wise Entering Rate % on Sale Rate for Fixing MRP. |  |  |
| 90 | MRP Wise Margin |  |  |
| 91 | OffLine Stock Updation For Godown Transfer |  |  |
| 92 | Auto Load Recent Batch No |  |  |
| 93 | DC Conversion |  |  |
| 94 | Allow to get TCS Paid Amount in Purchase |  | If this option is enabled, Will allow to get TCS Paid Amount in Purchase. |
| 95 | Allow to Edit Delivery Date in Profoma |  | Marked --> Allow to Edit Delivery Date in Profoma Unmarked--> Not Allowed to Edit Delivery Date in Profoma |
| 96 | Calculate PTR and PTS inclusive of tax |  | Marked --> PTR and PTS will be calculated inclusive of tax. Unmarked--> PTR and PTS will be calculated inclusive of tax. |
| 97 | Load selected supplier items only in PO & Purchase |  | On Marking this option , Selected supplier items only loaded in PO and Purchase. |
| 98 | Purchase from Purchase Order only |  | On Marking this option , Purchase allowed only by converting Purchase order. Manual purchase not allowed. |
| 99 | Get additional charge amount in the purchase for the landing cost calculation |  | On Marking this option , A prompt will be asked for getting the additional charge in the purchase .The additional charge amount will be used only for the landing cost calculatio... |
| 100 | Include TCS Amt in Purchase Amount |  | If this option is enabled, TCS Amount will be added in Overall Purchase amount. If this option is disabled, TCS Amount will not be included in the purchase Amount |
| 101 | Dont Allow to edit rates with Purchase from PO only |  | On Marking this option , Rate edit not allowed for the Purchase converted from PO only. |
| 102 | Allows to provide Duedate for the Purchase entry |  | In Purchase screen, Allows to give the Due Date for the choosen Purchase Entry and this will be shown in outstanding report. |
| 103 | Get HSN Code only when Product not having HSN Code in Purchase Entry |  | If this option is enabled, it will ask for HSN Code when the products not having HSN Code. If this option is disabled,it will ask HSN Code even the products having HSN Code |
| 104 | Cash Discount Not Applicable in Item wise discount |  | If this option is enabled, cash discount not available in item wise discount. Cash discount for Overall Purchase amount only. If this option is disabled, cash discount will be a... |
| 105 | Allow Auto Load To-Godown Stocks in Godown Transfer(New Entry) |  | When enabled,Will ask for Confirmation whether to AutoLoad selected To-Godown Stocks or not in Godown Transfer(New Entry) for E-Way purpose. |
| 106 | Enable Purchase Order Approval[Whatsnow] Based on PO Amount–Wise User Mapping |  |  |
| 107 | Fetch Age based on Transaction Date in Godown transfer |  | When enabled, Will Fetch age from transaction Date in Godown transfer for Report:1639 |
| 108 | Don't allow to edit re-order quantity in Indent / Purchase Order |  | When enabled, users will not be allowed to edit re-order quantity in Indent / Purchase Order screen |

## Stock Value Options (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Show Stock Value based on Weighted Average Costrate |  | If this option is enabled, Stock Value will be Shown based on the Weighted Average Costrate in Closing Stock Reports. |
| 2 | Stock Value based on |  |  |
| 3 | With Free |  |  |
| 4 | With Tax |  |  |
| 5 | % Maintenance of Stock Value | number |  |
| 6 | Stock Calculation based on |  |  |

## Stock and Sales Report(Advanced Options) (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | OtherSales Value Add in Sales Value |  |  |
| 2 | Stock Value With Tax Amount(Netrate) |  |  |
| 3 | Show Excess Stock Qty Also |  |  |
| 4 | Export To |  |  |
| 5 | Sales Order Based On |  |  |
| 6 | NonMoveDays | number |  |
| 7 | Print Purchase Bills |  |  |
| 8 | Print Return Claims |  |  |
| 9 | Show Free |  |  |
| 10 | With (+) Sign |  |  |
| 11 | Added with Qty |  |  |
| 12 | Free Separatly |  |  |
| 13 | Show Free in Opening,Closing and Previous-Month Sale |  |  |
| 14 | With (+) Sign |  |  |
| 15 | Added with Qty |  |  |
| 16 | Stock Value Calculate on Qty+Free |  |  |
| 17 | Stock Value Calculate on Sales Rate |  |  |
| 18 | Other Sales Based on Customer Category |  |  |
| 19 | Total Sale Bill Amount(CA and CF) |  |  |
| 20 | Auto Fill Order Quantity |  |  |
| 21 | Show Replacement Given Sales As |  |  |
| 22 | Print Selected Company Continously |  |  |
| 23 | Print Expiry Items |  |  |
| 24 | Print Rep Commitments |  |  |
| 25 | Previous Two Month Sales |  |  |
| 26 | Print Big Font Only ( Product Name Length Will be Reduced) |  |  |
| 27 | No of Lines Per Page | number |  |
| 28 | Sales Order Rate | number |  |
| 29 | Show Delivery Challan In |  |  |
| 30 | Print Due Items |  |  |
| 31 | Order Qty Calculate on Sales Qty+Free |  |  |
| 32 | Purchase Order Based on Product Master Mapping Only |  |  |
| 33 | Default Re-order lead time in days | number | No.of days of Inventory to be ordered in Auto Purchase ordering (Reorder process) |
| 34 | Re-order inventory - average sales calculation days | number | No.of days of sales to be considered for calculating the Average sales per day |
| 35 | Category wise ROL & Ordering is needed for auto re-order processing |  | As per the Re-order flow, item wise ROL checking and Ordering will happen. By enabling this configuration, re-ordering process will work for the whole category of items checking... |
| 36 | Cancel the Today PO for the same Supplier |  |  |
| 37 | Allow to show purchase history in the stock and sales report |  | Shows the purchase history in stock and sales report if marked |
| 38 | Don't show Inactive MFR's in Stock and Sales(Old) |  | Mark-->This option will not show Inactive MFR in Stock and Sales(Old Report) with Company Wise Option. UnMark-->This option will show Inactive MFR in Stock and Sales(Old Report)... |
| 39 | Send mail to company instead of Division in Stock and sales - with customization option Report |  | When enabled,Mail will be sent to Company instead of Division selected with company wise option |
| 40 | Don't Show In-Active Products in Stock and Sales - With Customization option Report |  | By enabling the Option,it will not show In-active products in Stock and Sales - With Customization option Report |
| 41 | Re-Order Qty based on Sales Order Qty |  | By enabling the Option,Reorder qty will generate based on pending Sales order qty. |
| 42 | Re-Order Qty Based on Purchase Pack |  | Marked --> Will generate Reorder Qty based on multiples of Purchase Pack Unit. Unmarked--> Will not generate Reorder Qty based on multiples of Purchase Pack Unit. |

## Production (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow to Edit Purchase After QC |  |  |
| 2 | Skip QC and Enable Auto-Batch From Kit Configuration |  | Marked --> This option will skip the QC for Production and Enable the Auto-Batch from Kit Configuration. This will generate Auto Batch for Production Target and Finished Goods |
| 3 | Show Recently Viewed Menus |  |  |
| 4 | Use Production Audit for Finished Goods |  |  |
| 5 | Allow to use the BOM Edit |  |  |
| 6 | BatchNo from Production Plan to Finished Goods |  |  |
| 7 | QC for Purchase-Production Plan-Finished Goods |  |  |
| 8 | Assign Sales Tax from Product Master |  |  |
| 9 | Don`t create New Batch for Ingredients. |  |  |
| 10 | Add Yield %-Waste % calculation on BOM |  |  |
| 11 | Item (Kit) Wise Production |  |  |
| 12 | Show additional Cost in Finished Goods |  |  |
| 13 | Enable Multiple Quality Check(QC) in Finished Goods Qc |  | On Marking this option , Multiple Quality Check process will involved in Finished Goods Qc |
| 14 | Partial BOM in Production for Planned Issue |  | Marked --> Allows to do Partial BOM in Production for Planned Issue(Issue of Material). |
| 15 | Allow "Trade As Is" In Production...? |  | On Marking this option , Products Mapped With PrepareStatus as "Trade as Is" will be available for Production Module |
| 16 | Show Bill of materials in Finished Goods |  | When enabled,Bill of materials details will be shown. |
| 17 | Allow to get Kit Completion Date in Production Target Screen |  | Marked --> Kit Completion Date will be get in Production Target Screen, Based on this date product Shelf life will be calculated. |

## Branch tranfer (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow to Modify the STO's through NetTrade |  | When enabled, Allows to modify the Stock Transfer Out entries made through NetTrade |
| 2 | Allow to delete STO & STI processed through Nettrade(For HQ) |  | When enabled,Allow to delete STO & STI processed through Nettrade. |
| 3 | Don't Allow Generate Bill in NetTrade Sales Screen |  | When enabled,Will not Allow Generate Bill in NetTrade Sales Screen. |
| 4 | Truck Capacity Tolerence Wt For Validation ( In Tons) | number |  |
| 5 | SOA Expiry Days through NetTrade | number |  |
| 6 | Indent Expiry Days through NetTrade | number |  |
| 7 | Default Delivery Days From Indent Date | number |  |
| 8 | Truck Loading Based On |  |  |
| 9 | Include branch prefix for STO through NetTrade |  | When enabled, sto number is appeneded with outlet id in the receiving outlet. |
| 10 | Apply HQ Scheme/Offer for Transfer out |  | Marked --> HQ Offer is applied for transfer out also Unmarked--> HQ Offer will not be applied for transfer out |
| 11 | Load different serial code (BS) for the branch transfer with different GSTNs |  | Marked --> The serial code will be changed to `BS` on choosing the branch with different GST from the company Unmarked--> Serial code will be remain as same as chosen at the tim... |
| 12 | Allow product discount (Branch Transfer) |  | Marked --> Allows user to enter the product discount percentage in Branch transfer unmarked--> Do not Allows user to enter the product discount percentage in Branch transfer |
| 13 | Dispatch manager Loading Based On |  |  |
| 14 | Below Purchase Rate |  |  |
| 15 | Auto Weight Calculation |  |  |
| 16 | Allow to Enter Stock InWards for HQ Customers Also |  |  |
| 17 | Stock Transfer Send After Lorry Packing |  |  |
| 18 | Stock Transfer BY HQ Advise Only |  |  |
| 19 | Dont Allow To Delete if STO Generated thru Indent |  |  |
| 20 | Don`t Allow Rate Change |  |  |
| 21 | Modify the Bill Already Printed |  |  |
| 22 | Delete the Bill Already Printed |  |  |
| 23 | MRP from customer wise rate settings |  |  |
| 24 | Print Pickslip format in Truck Details |  |  |
| 25 | Don`t Allow STI Modification (For HQ) |  |  |
| 26 | Allow Stock Update Without LR in STI ( For HQ) |  |  |
| 27 | Excise Duty Rate on MRP % | number |  |
| 28 | Calculate based on |  |  |
| 29 | Branch Wise Rate Setting |  |  |
| 30 | Increase Rate | number |  |
| 31 | With Tax Calculation |  |  |
| 32 | Sales Rate as Purchase Rate in NetTrade import |  |  |
| 33 | Batch Auto Selection |  |  |
| 34 | Change Tax in Branch Sales Return |  |  |
| 35 | Change Tax in Branch Outward |  |  |
| 36 | Check Pending Transactions in Outward |  |  |

## Accounts Config (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow Excess Limit Amount : | number |  |
| 2 | Voucher Display |  |  |
| 3 | Date wise Search |  |  |
| 4 | Print Voucher No |  |  |
| 5 | Modify Voucher Date |  |  |
| 6 | Modify Previous voucher |  |  |
| 7 | Delete Previous voucher |  |  |
| 8 | Allow Modify Or Delete Deposited Cheques |  |  |
| 9 | Auto Lock Billing When Cheque Bounce |  |  |
| 10 | Show Branch A-c |  |  |
| 11 | Allow Duplicate Reference Number in voucher |  |  |
| 12 | Maintain Reference Number for Cheque Receipt Also |  |  |
| 13 | Allow to use Post Dated Cheques in Cheque Receipt Entry. |  |  |
| 14 | Day End Process Required |  |  |
| 15 | Month End Process Required |  |  |
| 16 | Opening Stock Value From Opening Stock Entry |  |  |
| 17 | Deduct PostDate Cheque Amount in Balance |  |  |
| 18 | Auto Adjustment in Voucher Entry |  |  |
| 19 | Show Pending Cheques in Voucher Entry |  |  |
| 20 | Allow Excess Entry If Party Having Balance |  |  |
| 21 | Deduct PDC Cheque Amount While Cheque Deposit |  |  |
| 22 | Doc. No. Wise Consolidate Cheque Deposited Value in BRS |  |  |
| 23 | Cheque Transaction Reflect in Ledger-Bank A-c without Maintain Cheque Deposit and BRS. |  |  |
| 24 | Pending Sales Returns - Purchase Returns dont post in Customer - Supplier Ledger. |  |  |
| 25 | Pending SR also adjust in Billing |  |  |
| 26 | Bill wise Revert for Cheque Return |  |  |
| 27 | Show Bills only in Bill->Outstand details |  |  |
| 28 | Cash or Cheque payment mode validation in A-c Head Lov for Customer |  |  |
| 29 | Show Cash - Cheque Balance |  |  |
| 30 | Allow Payment Discount even DISC. already given in bill. |  |  |
| 31 | Suppress Sundry Dr. |  |  |
| 32 | Suppress Sundry Cr. |  |  |
| 33 | Suppress Cash Sales |  |  |
| 34 | Suppress Cash Receipt |  |  |
| 35 | Suppress Cash Payment |  |  |
| 36 | Disc. % Limit for Users | number |  |
| 37 | Collecting the payment after the days- Raise the Debit note for Discounted Bills. | number |  |
| 38 | Raise Auto Debit Note |  |  |
| 39 | Days for warning on over due bills. | number |  |
| 40 | Days for Lock on over due bills. | number |  |
| 41 | Allow Shortage Limit Amount : | number |  |
| 42 | Seperate ledger posting for Sales and Purchase Freight amount |  | By enabling the Option Sales Freight amount is posted to PACKING CHARGE and Purchase freight amount is posted to PACKING CHARGE(EXPENSES). |

## Approval config (Approval config)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Enable the voucher approval for the user |  | Marked --> Enable the approval access in the whatsnow unmarked-->Disable the approval access in the whatsnow |
| 2 | Enable the Discount/Rate approval for the user |  | Marked --> Enable the Discount/Rate approval access in the whatsnow unmarked-->Disable the Discount/Rate approval access in the whatsnow |
| 3 | Enable the Purchase Order approval for the user |  | Marked --> Enable the Purchase Order approval access in the whatsnow unmarked-->Disable the Purchase Order approval access in the whatsnow |
| 4 | Enable Credit Limit Approval in Sales Order |  | Marked --> Enable Credit Limit Approval access for Sales Order in the whatsnow unmarked-->Disable Credit Limit Approval access for Sales Order in the whatsnow |

## Audit Config (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Audit Settings |  |  |
| 2 | Enable Audit For Mission Critical Operation |  |  |
| 3 | Enable Audit For Information Critical Operation |  |  |

## Scrolling Options (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Old Report Format |  |  |
| 2 | Outstanding Reminder Message | text |  |
| 3 | Ledger Name Diff B/W Current year and Last year Scroll Enable |  |  |
| 4 | Scrolling Messages |  |  |
| 5 | Expiry Details |  |  |
| 6 | Non Moving Products |  |  |
| 7 | Non Moving Products | number |  |
| 8 | Long OverDue Customer Details |  |  |
| 9 | Having Balance > | number |  |
| 10 | And Age > | number |  |
| 11 | With Name and Ads |  |  |

## Earnsmart (other)

| # | Setting | Type | Help |
|---|---|---|---|
| 1 | Allow to edit the ItemDetails |  |  |
| 2 | Allow to edit the FREE |  |  |
| 3 | Allow to Edit Pdisc |  |  |
| 4 | Allow to Edit Cdisc |  |  |
| 5 | Show Rate History |  |  |
| 6 | Hide Receipt Entry |  |  |
| 7 | Show Analytics |  |  |
| 8 | Allow Free Qty greater then Qty |  |  |
| 9 | Auto Sync |  |  |
| 10 | Allow to Edit/Delete Receipt Entry after the Approval |  |  |
| 11 | Show Sales only in EarnSmart receipt Invoice wise adjustment |  |  |
| 12 | Make data archive process regularly to view Analysis reports in EarnSmart |  | Each time when you open any menus or while closing & opening the application, it will do some data archive process to show the analysis reports in EarnSmart. If you enable this ... |
| 13 | Show Pack along with Product Name |  | Marked --> Pack Name will be displayed along with the Product Unmarked--> Pack Name will not be displayed along with the Product |
| 14 | Show Mfr along with Product Name |  | Marked --> Manufacturer Name will be displayed along with the Product Unmarked--> Manufacturer Name will not be displayed along with the Product |
| 15 | Edit route in Earnsmart |  | Marked --> Allow to edit route planner in earnsmart Unmarked--> Dont allow to edit route planner in earnsmart |
| 16 | Show Alias Name in Earnsmart |  | Marked --> Show Alias Name in Earnsmart Unmarked--> Dont Show Alias Name in Earnsmart |
| 17 | Rate From Price Master in Earnsmart |  | Marked --> Rate From Price Master in Earnsmart .Please Give CompleteSync to reflect price master rate in Earnsmart Unmarked--> Will Not Show The Rate which was setted In Price M... |
| 18 | Competitor Remarks in Earnsmart |  | By enabling the Option the rep can give competitor Remarks From Earnsmart. |
| 19 | KIV products in Earnsmart |  | By enabling the Option the rep can mark keep in view products From Earnsmart. Next Time When Rep Takes Order For That Retailer Marked Products Will Show First |
| 20 | Show Description of the Product in Earnsmart |  | Marked --> Will show Description of the Product in Earnsmart Unmarked--> Dont Show Description of the Product in Earnsmart |
| 21 | Show Tax Percentage in Item Details |  | Marked --> Show tax Percentage of an item in Earnsmart Unmarked--> Do not Show Tax Percentage of an item in Earnsmart |
| 22 | Hide Order value |  |  |
| 23 | GPS mandatory in Earnsmart |  | Marked --> GPS tracking is mandatory for EarnSmart transactions Unmarked--> GPS tracking is not mandatory for Earnsmart transactions |
| 24 | Device Based Login in Earnsmart |  | Marked --> User will be asked to Enter OTP for login Unmarked--> User will be asked to enter the username and password NOTE : This Setting will be applied to all Companies |
| 25 | Allow Freeqty alone In Earnsmart |  | Marked --> Allow to Freeqty without Qty In earnsmart Unmarked--> Dont Allow to to Freeqty without Qty in Earnsmart |
| 26 | Allow billing In Earnsmart |  | Marked --> Allow to billing In earnsmart Unmarked--> Dont Allow for billing in Earnsmart |
| 27 | Allow roundoff type Earnsmart |  | Marked --> Roundoff type In earnsmart Unmarked--> Disable roundoff type for billing in Earnsmart |
| 28 | Allow roundoff value Earnsmart |  | Marked --> Roundoff value In earnsmart Unmarked--> Disable roundoff value for billing in Earnsmart |
| 29 | Allow Modify Delete operation for Earnsmart Bill |  | Marked -->Can Do modify and Deletion in Billing For Earnsmart Unmarked--> Disable modify and Deletion in Billing For Earnsmart |
| 30 | Show Stock by default in product details |  | Marked --> Will Show Stock by default in product details. Unmarked--> Stock will not shown by default and after entering the qty stock will display |
| 31 | Required Route Planner in EarnSmart |  | Marked --> EarnSmart will work based on the Route Planner Unmarked--> EarnSmart will work without route planner and have to select customer directly and then proceed |
| 32 | Manage Retailer stock information from EarnSmart |  | Marked --> Retailer stock is available in order taking itself and the information is stored Unmarked--> Not ask for Retailer Stock |
| 33 | Phone Order / Visit Order classification required in EarnSmart |  | Marked --> Phone Order / Visit Order classification is available to know the order type Unmarked--> All Orders will considered as Visit Order |
| 34 | Frequent Products required in EarnSmart |  | Marked --> To view the products where the Customer Buys Often Unmarked--> Cannot Known about which the Customers Frequent Product |
| 35 | EarnSmart Data Port ID | number |  |
| 36 | Set Customer Default Bank as True in Mobile APP |  |  |
| 37 | New offer/New Item message send to Rep after Purchase entry |  | While making purchase if offer is available that offer is directly sent to rep in earnsmart |
| 38 | Customer Authentication for Receipt Process |  | It is used to get the authentication while making receipt in earnsmart |
| 39 | Hide Settings Menu |  | It is used to hide the settings menu in earnsmart |
| 40 | Hide Visit Menu |  | It is used to hide the visit menu in earnsmart |
| 41 | Support Offer Management for Auto bill |  | While making order in earnsmart,the offer created in offer manager is automatically applied |
| 42 | Show Box Pack in Earnsmart |  | When enabled,Will Show Box Pack in Earnsmart. |
| 43 | Show Pending Order Stock in Earnsmart |  | When enabled,Show Pending Order Stock in Earnsmart |
| 44 | Enable Geo-Fencing |  |  |
| 45 | Maximum Distance Range away from Customer location[In Meters] | number |  |
| 46 | Allow to Edit Customer Location |  |  |
| 47 | Maintain Repwise Itemwise Target |  | By enabling the option Distributor can set the Target for an Product to be achived for SalesMan. |
| 48 | Show Outstand in Offline in Earnsmart |  | When enabled, Outstand will be shown with the last sync data in offline mode in Earnsmart |
| 49 | Allow Expiry Return in Earnsmart |  | Marked --> Allow to Expiry return In earnsmart Unmarked--> Dont Allow for Expiry return in Earnsmart |
| 50 | Offer Management in Earnsmart |  | By enabling the Option Offer Management will be applied in Earnsmart. Note : As of now Offers in packing is Not supported |
| 51 | Restrict change of payment type in Earnsmart |  | By enabling the Option SalesMan Cannot able to modify if the payment type .It will work based on the option from customer master |
| 52 | Customer wise Rate setting in Earnsmart & WebOrder |  | Marked --> Customer wise Rate will be applied in Earnsmart & WebOrder.For that Rate From price master should be disabled.Please Give CompleteSync to reflect customer wise rate i... |
| 53 | Allow Sales Return in Earnsmart |  | Marked --> Allow to return In earnsmart Unmarked--> Dont Allow for return in Earnsmart |
| 54 | Credit Days Validation For Order in Earnsmart |  | Marked --> Credit days from the customer master will be validated in order Unmarked--> Credit days will not be validated NOTE: This option will work only when Earnsmart is Online. |
| 55 | Enabling Location Tracking For Rep |  | Marked --> Location of the rep will be tracked. |
| 56 | Restrict the order for customer based No of outstanding bills |  | By entering the no of due bills in the Customer master, based on the limit it will restrict the order for the customer in Earnsmart. NOTE: This option will work only when Earnsm... |
| 57 | MFR Order in Earnsmart |  | Marked --> Mfr wise Order can be created in the Earnsmart.For that Mfr wise Billing option should be Enabled. |
| 58 | Category Wise Search in Earnsmart/Whatsnow |  | Marked --> If the Option is enabled , product can be searched Item Category Wise.Please give complete Sync in Earnsmart after changing the category. |
| 59 | Allow to Send Mail/Print for EarnSmart Sales Order from POS |  | If this option is enabled, Mail/Print will be generated from POS based on the profile configured in EasyPrint for Sales Order |
| 60 | Digital Signature in Earnsmart |  | By enabling the Option Authorized Person Need To Give a Sign while Making the Bill. |
| 61 | Image Capturing in Earnsmart |  | By enabling the Option Image Can Be Attached with Sales Order And The Order Will Be Move To Approval. |
| 62 | Allow SalesDc in Earnsmart |  | Marked --> Allow to make SalesDC In earnsmart Unmarked--> Dont Allow SalesDc in Earnsmart |
| 63 | Load Credit/Cash Discount from Customer Master |  | When enabled,Load Credit/Cash Discount from Customer Master in Earnsmart |
| 64 | Customer Creation in Earnsmart |  | By enabling the Option the rep can create the Customer From Earnsmart. NOTE: This option will work only when Earnsmart is Online |
| 65 | Delivery Address in EarnSmart |  | If this option is enabled, Will get Delivery Address in Earnsmart for Bill and Order. |

