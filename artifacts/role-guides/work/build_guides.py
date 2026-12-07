from pathlib import Path
from PIL import Image
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
ROOT=Path(__file__).resolve().parent
OUT=ROOT.parent/'output'; OUT.mkdir(exist_ok=True)
SHOTS=ROOT/'screenshots'; ASSETS=ROOT/'figures'; ASSETS.mkdir(exist_ok=True)
# Crop original screenshots only to enlarge the controls relevant to each task.
crops={
 'login':('login',(800,160,1260,610)),
 'student-form-top':('student-submit',(275,155,900,850)),
 'student-form-bottom':('student-submit',(275,845,1238,1730)),
 'student-response':('student-assignments',(275,490,1240,960)),
 'guide-response':('guide-assignments',(275,490,1240,960)),
 'hod-response':('hod-assignments',(275,490,1240,960)),
 'pg-compose':('pg-create',(275,345,1240,1270)),
 'pg-audience':('pg-selected',(275,345,1240,830)),
 'pg-review-controls':('pg-review',(275,550,1240,1160)),
 'pg-extension':('pg-extend',(275,980,1240,1390)),
 'hod-guide-controls':('hod-guides',(275,690,1240,1085)),
 'hod-grant':('hod-add-guide',(275,300,1240,710)),
 'dean-provision':('dean-roles',(275,170,610,720)),
 'role-menu':('role-switch',(750,0,1265,400)),
 'guide-title-details':('guide-details',(240,65,1040,690)),
 'hod-decision':('hod-review-decision',(300,65,980,690)),
 'dean-decision':('dean-finalize-decision',(300,65,980,690)),
 'drug-review':('dean-drug-review',(360,65,920,690)),
}
for name,(source,box) in crops.items(): Image.open(SHOTS/(source+'.png')).crop(box).save(ASSETS/(name+'.png'))
def fig(name): return (ASSETS/(name+'.png')) if (ASSETS/(name+'.png')).exists() else SHOTS/(name+'.png')
# Each task includes a real interface screenshot, numbered actions, and a completion check.
def page(title,route,steps,image,caption,check,note=''):return dict(title=title,route=route,steps=steps,image=image,caption=caption,check=check,note=note)
def start(role,scope,flow):
 return page('Sign in and open your '+role+' workspace','https://pu-fop.vercel.app/login',[
 'Open the portal link in a desktop browser and click Continue with Google.',
 'Choose the institutional Google account that has been registered or granted this role. Complete the Google sign-in prompts.',
 'Wait for the dashboard to finish loading. Check your name and the role shown at the top right before opening a record.',
 'If you have more than one assigned role, open the role button and select '+role+'. Wait for the sidebar and dashboard to update.',
 'If the expected role is missing, ask the Dean or administrator to check the grant for the exact email you used.'
 ],'login','The shared portal sign-in screen. Use your institutional account.', 'Your name and '+role+' role are visible and the correct sidebar has loaded.',scope+' Workflow: '+flow)
def support(role,img='feedback'):
 img={'Guide':'guide-feedback','HOD':'hod-feedback','Dean':'dean-feedback'}.get(role,img)
 return page('Get help and finish your session','Feedback or Help and FAQs',[
 'Before reporting a problem, check the active role and remove any search or status filters. Use Refresh or Reload once if data failed to load.',
 'If a save or submission times out, reopen the record and check its status before trying again. A spinner or a click alone does not confirm success.',
 ('Open Help & FAQs for portal guidance. Contact your Guide or institute support if your profile, guide assignment or submission access is wrong.' if role=='Student' else 'Open Feedback. Enter a short Subject and a Description containing the page, action, expected result and exact error.'),
 ('Include the affected title or assignment and the time of the problem when contacting support. Never share passwords or sign-in codes.' if role=='Student' else 'Click Submit Ticket and confirm the new item appears in Your Tickets History. Follow its Open, In Progress or Resolved status.'),
 'When you finish, click the Sign Out icon in the top-right bar, especially on a shared computer.'
 ],img,'Use the relevant help screen and the top-right Sign Out control.', 'Your issue has a clear report or ticket, and your session is signed out when finished.', 'If role switching fails, the current dashboard remains active. Reload and verify the role label before making any change. If the whole site is unreachable on multiple networks, report the URL, time and browser error to the administrator.')
def assignments(role,img):
 return page('Complete work assigned to you','My Assignments',[
 'Open My Assignments. Read your completion count, then use Assignment status or Search assignments to find the work.',
 'Read the assignment title, instructions and due date. Enter an answer for each item. For document work, paste a link that the reviewer can open.',
 'Use Save private draft if you need to return later. A private draft has not been sent to the reviewer.',
 'When ready, click Submit assignment. Confirm the card changes to Awaiting review.',
 'If Changes requested appears, open Progress and feedback history, address the comments and submit again before the deadline.',
 'Check for Completed after review. If Overdue locks editing, ask the PG Director for an extension.'
 ],img,'Assignment response fields and the separate draft and submission buttons.', 'Accepted work appears as Completed and increases the completed-assignment count.', 'Assignments do not require a finalized research title. A submitted response is awaiting review; only accepted work counts as completed.')
student=[start('Student','Use this guide to set up your profile, submit your topic, respond to assignments and submit your presentation.','Profile → title submission → Guide review → HOD review → finalization → PPT submission. Assignments run independently.'),
page('Complete your profile on first sign in','Complete Your Profile',[
 'If the first-login profile screen opens, enter your full name and correct University ID or Enrollment No.',
 'Choose your Institute. This enables the dependent Department and Guide selections.',
 'Choose the department in which you are registered and select your assigned Guide. Do not guess if the expected person is missing.',
 'Check all details and click Save & Continue. Wait for the dashboard to open.',
 'If you later discover an incorrect institute, department or guide, request a correction through your institute staff.'
],'student-onboarding','First-login academic profile form. Sample details are illustrative.','The dashboard opens with your academic profile and assigned guide available.'),
page('Read your dashboard and title status','Dashboard',[
 'Check the submission window notice and the displayed Guide before starting your title.',
 'Use My assignments or Open assignments to access work sent by the PG Director.',
 'Use Submit Topic or View title submission to open your research proposal.',
 'Read My Submission and the approval timeline to identify the current review stage. Look for reviewer feedback when a revision is requested.',
 'For presentation access, open Submit Topic and confirm that the page explicitly says Your finalized title.'
],'student-dashboard','Student dashboard with assignments, submission window and title timeline.','You know whether your next task is a title action, an assignment or a presentation.','Some dashboard labels combine HOD acceptance and finalization. PPT availability is controlled by the finalized title screen, not by that label alone.'),
page('Enter your research title and proposal','Submit Topic',[
 'Open Submit Topic while your institute submission window is open. If it is closed, contact institute staff.',
 'Enter a specific Dissertation Title and a Statement of Novelty explaining the proposed contribution.',
 'Select the applicable drug names and dosage forms from the catalogue. If an item is absent, use Drug Requests instead of selecting an unrelated item.',
 'Complete the required subject, project domain, tools and work-location fields. Add excipients, keywords and methodology where applicable.',
 'Select relevant Expected Deliverables and review the full form for accuracy.'
],'student-form-top','Example Pharmaceutics proposal form. Other departments show their own fields.','All required fields for your department are complete.','The pictured form is a Pharmaceutics example. Department-specific forms and validation rules differ; follow the labels and required markers on your own screen.'),
page('Validate submit and revise your title','Submit Topic',[
 'Review the validation or alignment result shown by your department form. Follow any failed checks or suggestions and correct the proposal.',
 'When the form permits submission, review the title and all answers once more, then click Submit Your Title or the submission button displayed for your department.',
 'Wait for the success message and return to Dashboard. Confirm your title is recorded and awaiting Guide review.',
 'If revisions are requested, read the reviewer comments, reopen Submit Topic, correct the requested fields and submit the revised version.',
 'If a previously submitted title is locked, ask the reviewer or Dean to request revision or grant edit access. Do not create a duplicate proposal.'
],'student-form-bottom','Lower proposal form with deliverables, submission status and submission control.','The submission is recorded and its review status is visible after reopening the dashboard.','Validation is a form check, not a guarantee of novelty or academic approval. Research assignments can still be completed while title review is pending.'),
assignments('Student','student-response'),
page('Upload and submit your finalized title PPT','Submit Topic after title finalization',[
 'Open Submit Topic. Confirm Your finalized title and Submit your presentation are visible.',
 'Read the presentation instructions, deadline and displayed size limit. Prepare a .pptx file within that limit.',
 'Use Upload or replace draft to choose the file. Keep the page open until the upload is verified as a draft.',
 'Check the filename. Use Download to inspect the saved draft if needed. Uploading alone does not send it for review.',
 'Click Submit this draft and confirm the presentation becomes Awaiting review.',
 'If a reviewer requests revision, read the feedback, upload the corrected file and submit the new draft. Confirm Reviewed and accepted when approved.'
],'student-ppt','Finalized-title presentation screen with a verified draft and Submit this draft.','The file is submitted for review, or reviewed and accepted after the reviewer acts.','PPT submission opens only after finalization. If an upload is interrupted or remains unverified, upload again and confirm the draft before submitting.'),
page('Request a missing drug or dosage form','Drug Requests',[
 'Open Drug Requests and choose the drug or dosage-form request type shown on the page.',
 'For a drug, enter the name and the relevant category and therapeutic information. For a dosage form, enter its name.',
 'Explain why the item is needed for your research and why the existing catalogue choices are unsuitable.',
 'Click the corresponding Submit request button and confirm the request appears under My Requests.',
 'Return to check its review status. If approved, look for the item in the title form. If rejected, read the rejection reason before responding.'
],'student-drugs','Drug request form and My Requests status list.','Your request appears in the list with its current decision.','Approval adds an item to the portal catalogue. It does not itself approve your research title.'),
page('Use the repository and similarity information','Repository and Similarity Check',[
 'Open Repository to browse the title records available to your account.',
 'Search dissertation titles and use the domain filter to narrow the list.',
 'Read the title, domain and available status for research context. Develop your own proposal and cite any sources you use.',
 'Open Similarity Check if you need to confirm whether a verified score is available.',
 'When the page says Similarity score not available, use the validation checks in your own title form and discuss originality with your Guide.'
],'student-repository','Repository search and domain filter.','You have found relevant background titles without treating portal listings as an originality certificate.','The current Similarity Check page does not provide a verified comparison score.'),
support('Student','student-help')]
guide=[start('Guide','Use this guide to review titles from your assigned students and complete assignments sent to you.','Review Queue → inspect full application → accept, request revision or reject. My Assignments is your own work inbox.'),
page('Find your assigned proposals','Review Queue',[
 'Open Review Queue and check Pending Your Action and Total Assigned Submissions.',
 'Locate the student by name, enrollment ID and title. Confirm that the proposal belongs to your assigned student.',
 'Click View Full Application to inspect the complete submission.',
 'Review novelty, the proposed drug or subject, methodology, tools, location and department-specific fields.',
 'Close the details dialog and prepare clear feedback before choosing a decision.'
],'guide-title-details','Full application details opened from the Guide Review Queue.','You have checked the full proposal and identified the next review decision.'),
page('Accept request revision or reject a proposal','Review Queue',[
 'Use Feedback / Remarks to explain your assessment. Be specific about changes the student must make.',
 'If the proposal is suitable, click Accept & Forward to HOD. Confirm the status becomes guide accepted and the pending count updates.',
 'If the student should improve the existing proposal, enter feedback and click Request Revision. Remarks are required.',
 'If rejecting the proposal, enter the required Rejection Reason and click Reject. Confirm the rejected status.',
 'Reopen the queue after any decision to verify the saved status. Review a revised proposal when it returns to your queue.'
],'guide-queue','Guide decisions are separate controls with different feedback requirements.','The chosen decision and resulting title status are recorded.','Accepting a title forwards it to the HOD; it does not finalize the title or approve a PPT.'),
assignments('Guide','guide-response'),
page('Switch roles without mixing workspaces','Top-right role button',[
 'Check the role label before reviewing a proposal or completing an assignment.',
 'If your account has multiple roles, click the current role button and choose an assigned role.',
 'Wait for the dashboard and sidebar to change. Confirm the role label matches the work you intend to do.',
 'Use Guide Review Queue for your assigned student proposals. Use My Assignments for work assigned to you personally.',
 'If switching fails, reload and check the role again. Ask the Dean or administrator to correct missing or incorrect grants.'
],'role-menu','Example multi-role menu. Your list contains only roles assigned to your account.','The active role and sidebar agree before you take an action.'),support('Guide')]
hod=[start('HOD','Use this guide to review guide-accepted proposals, manage guides and supervise institute title records.','Review Queue → full form → forward or send back. Manage Guides controls guide grants and student allocation.'),
page('Review proposals forwarded by guides','Review Queue',[
 'Open Review Queue and check Pending Review, Forwarded and Sent Back.',
 'Find the student and title, then click View full form.',
 'Read the proposal, novelty, guide information and department-specific details.',
 'Scroll inside the dialog to HOD Decision. Add remarks that explain your assessment.',
 'Confirm that the record is Awaiting Review before making your decision.'
],'hod-review','HOD submission details before the decision area.','The proposal has been inspected and your decision is ready.'),
page('Forward a title or send it back for edits','Review Queue then View full form',[
 'For a suitable proposal, click Forward to PG Director & Dean.',
 'Confirm the title moves to the forwarded or HOD-accepted state after the dialog closes.',
 'For changes, write clear remarks describing what the student must revise, then click Send Back for Edits.',
 'Verify the Sent Back count or revised status. The student should use the existing proposal to make changes.',
 'Use All Titles to follow later stages. Finalization is a separate decision; HOD forwarding does not itself open PPT submission.'
],'hod-decision','HOD Decision controls at the bottom of the submission dialog.','The title is forwarded for the next stage or returned with actionable remarks.'),
page('Grant and remove Guide access','Manage Guides',[
 'Open Manage Guides and check the guide and student totals for your scope.',
 'Under Add New Guide Role, search for the user by their exact email or name.',
 'Check the matching identity carefully, then use Grant Guide Role for the intended staff member.',
 'Confirm the person appears in Active Guides. If the user cannot be found or falls outside your scope, ask the Dean or administrator.',
 'To remove access, locate the correct guide and use Remove Role. Check their student allocations first and verify the resulting guide list.'
],'hod-grant','Guide search results and Grant Guide Role controls in the local training example.','The intended guide grant is reflected in Active Guides.','Granting a role and assigning a student to that guide are separate tasks. Do not grant Guide access to a student merely because a broad search returned their name.'),
page('Assign or change a student guide','Manage Guides then Student Guide Assignments',[
 'Scroll to Student Guide Assignments and search by student name or enrollment number.',
 'Confirm the student identity and read Current Guide.',
 'Select the intended guide in Select new guide. If the guide is missing, resolve their Guide role and scope first.',
 'Click Change Guide and wait for the result.',
 'Reopen or refresh the list. Confirm Current Guide now shows the intended person and check the guide workload totals.'
],'hod-guide-controls','Student allocation controls with a guide selector for each student.','The student shows the correct current guide after the change.'),
page('Browse institute title records','All Titles',[
 'Open All Titles to view the records available within your institute scope.',
 'Search by title, student name or email.',
 'Use All Statuses to narrow the list to the stage you need.',
 'Inspect the matching student, guide and title. Expand a record if additional details are offered.',
 'Use Review Queue for review decisions and follow up with the relevant reviewer for later stages.'
],'hod-all','Institute title browser with search and status filtering.','You have located the intended title and checked its recorded stage.','Use the status on the individual record when checking progress. Aggregate approval counts in this legacy view may not reflect every current status label.'),assignments('HOD','hod-response'),support('HOD')]
pg=[start('PG Director','Use this guide to send assignments across institutes, review responses, track progress and review finalized-title presentations.','Research Progress → choose recipients → send work → review submissions → mark complete or request revision.'),
page('Check the student roster and progress','Research Progress',[
 'Open Research Progress and confirm the scope label says PG Director · All institutes.',
 'Review Registered students, No requests yet, Awaiting review and Overdue.',
 'Use Search registered students to find a student by name or university ID.',
 'Click the student name or View progress to see their assignments and feedback.',
 'Use Assign work on a student row for an individual assignment, or Create assignment for a wider audience.'
],'pg-roster','Faculty-wide student roster and progress summary. Sample counts are not production totals.','You have selected the intended student or identified the audience for new work.','Students can appear before submitting a title. The roster counts registered students; assignment audiences can also include staff.'),
page('Choose assignment recipients','Research Progress then Create assignment',[
 'Click Create assignment and open Recipients.',
 'Choose All students, All guides, All HODs or Everyone (all registered roles) when the assignment applies to that group.',
 'Choose Selected students for one or more named students. Use Find students, then tick the intended names and university IDs.',
 'Use Clear selection to start again. Select all students selects the student list; check the displayed count carefully.',
 'Confirm the recipient count before filling and sending the assignment.'
],'pg-audience','Selected students mode supports multiple checked recipients.','The intended audience and recipient count are correct.','Each person receives one private assignment even if they hold several roles. People who register later are not added automatically to an already-sent assignment.'),
page('Write and send an assignment','Create assignment',[
 'Enter a clear Assignment title that describes the required work.',
 'Set Deadline using the timezone named beside the field.',
 'Write Instructions explaining the task, scope and expected result.',
 'In What should students submit, enter one required response item per line, up to ten. Specify whether you expect written answers or a shared document link.',
 'Review audience, count, deadline and instructions, then click Send assignment to N recipients.',
 'Confirm the form closes and the work appears in Assignments and reviews. Recheck the list before retrying if the request appeared to time out.'
],'pg-compose','Assignment composer with title, deadline, instructions and response prompts.','The assignment is visible for the intended recipients.','No title approval or milestone setup is required. The current assignment response uses text and document links; tell recipients how to share linked files with the reviewer.'),
page('Review submitted work and record a decision','Assignments and reviews',[
 'Open Assignments and reviews and choose Awaiting review in Assignment status.',
 'Search by student or assignment title. Confirm the student and due date on the card.',
 'Read Submitted responses, including the version and submission time. Open any document link using your normal browser workflow.',
 'Enter Feedback. Click Mark complete when the work is satisfactory.',
 'If changes are needed, give specific feedback and click Request revision.',
 'Refresh or reopen the record to confirm Completed or Changes requested. Follow the history when the recipient resubmits.'
],'pg-review-controls','Submitted response with Feedback, Mark complete and Request revision.','Your decision is recorded and the student progress count changes when work is accepted.'),
page('Extend an assignment deadline','Assignment card then Extend deadline',[
 'Locate the assignment in Assignments and reviews.',
 'Expand Extend deadline and read the notice about the affected recipients.',
 'Enter the New deadline and a clear Reason for the extension.',
 'Click Extend for all recipients.',
 'Verify the new due date on the assignment and inspect Progress and feedback history.'
],'pg-extension','Extension form and its all-recipient scope.','The new deadline is recorded for the request.','An extension applies to every recipient of that request, even when opened from one student’s card.'),
page('Inspect titles and review presentations','Title Browser',[
 'Open Title Browser and use Find a student or title to locate the proposal.',
 'Check the title status and expand View submitted title fields for the proposal details.',
 'For a finalized title, inspect the presentation section and its submitted file status.',
 'Click Download to review the presentation. If a download link expires, request Download again.',
 'When the review controls are available, enter Reviewer remarks and click Accept or Request revision.',
 'Confirm the presentation status and Audit history show the saved decision.'
],'pg-titles','Finalized title with a submitted PPT and presentation review controls.','The submitted presentation is accepted or returned with feedback.','The current PG Director Title Browser provides title viewing and configured presentation review. Use the Dean workflow for finalizing a HOD-accepted title.'),
page('Review drug and dosage requests','Drug Requests',[
 'Open Drug Requests and use the search and status filter to locate Pending items.',
 'Click Review and inspect the requested name, type, requester and reason.',
 'Check whether the item is appropriate and whether it already exists in the catalogue.',
 'Add a Review Note. A reason is required for rejection.',
 'Click Approve or Reject, then verify the new status in the request list.'
],'drug-review','Drug request review dialog; the PG Director has the same decision fields shown here.','The decision is recorded; approval adds the requested item to the catalogue.','Approval takes effect immediately. This catalogue decision is separate from research title approval.'),support('PG Director')]
dean=[start('Dean','Use this guide to oversee research progress and manage title decisions, role grants, submission windows and announcements.','Monitor progress → review title records → finalize or return → manage access and institute submission dates.'),
page('Read the dashboard and faculty progress','Dashboard and Research Progress',[
 'Open Dashboard to review student and submission totals and recent title records.',
 'Use Browse Title Records for title administration, Configure Window for submission dates, or Write Announcement for a notice.',
 'Open Research Progress and confirm Dean · All institutes.',
 'Search the student roster and use View progress to inspect a student’s assignments and submission history.',
 'Use Assignments and reviews to examine status and overdue work. Coordinate with the PG Director for assignment creation, review decisions or deadline changes.'
],'dean-roster','Dean view of the faculty-wide roster. Assignment creation controls are not present.','You can identify students needing follow-up and route the action to the appropriate role.','The current Dean research view is for oversight. Creating assignments requires an assigned PG Director role and switching into that workspace.'),
page('Find and inspect title submissions','Title Browser',[
 'Open Title Browser. Search by title, student name or enrollment ID.',
 'Choose an Institute to enable its Department filter, then select a department if needed.',
 'Use the status filter to find HOD Accepted (Pending Dean) or another relevant stage.',
 'Click View Details on the correct student record and inspect all department-specific form fields.',
 'Check the title and academic details before finalization, revision or editing.'
],'dean-titles','Title Browser with institute, department and status filters.','The correct student submission is open for a decision.'),
page('Finalize a title or request revision','Title Browser then View Details',[
 'Find a HOD-accepted title and open View Details.',
 'Review the complete proposal and scroll to the decision controls.',
 'For final approval, click Finalize Title and wait for confirmation.',
 'If changes are needed, use Request Revision, provide the requested remarks and complete the confirmation or form shown.',
 'Reopen the title list to verify Finalized or Revision Requested. A finalized title enables the student presentation workflow.'
],'dean-decision','Decision controls for a HOD-accepted title.','The title has the intended saved status after the decision.','Do not finalize solely because a dashboard aggregate calls a record approved. Inspect the individual proposal and its current review stage.'),
page('Correct a title or manage student edit access','Title Browser',[
 'Locate the correct student and title before editing.',
 'Use Edit Title to open the inline title field, enter the agreed correction, then click Save. Use Cancel to abandon an unsaved change.',
 'To allow a student correction, use Unlock Title Edit Access for Student on the intended record.',
 'Confirm the Edit Granted indicator or unlock state after the action.',
 'When appropriate, use Lock Title Edit Access to close that permission again and verify the saved state.'
],'dean-edit','Open title editor with Save and Cancel controls.','The correction or edit-access change is visible on the intended record.','Coordinate substantive proposal changes with the reviewer and student. Editing text, requesting revision and finalizing are different actions.'),
page('Provision and revoke assigned roles','Role Grants',[
 'Open Role Grants & Provisioning and enter the exact user Email Address.',
 'Choose Guide, HOD, PG Director or Dean under Assigned Role.',
 'Select the correct Institute and Department where applicable. Set Allow profile/settings editing only when that permission is intended.',
 'Click Pre-provision User. Verify the email, role and scope under Provisioned Accounts.',
 'Ask the user to sign in with that exact email and switch to the new role if multiple roles are assigned.',
 'To revoke a grant, use Revoke Role Access on the correct row, check the confirmation and verify that the grant is removed.'
],'dean-provision','Role provisioning form. Review the identity and intended scope before saving.','The intended role grant appears in the account list or has been revoked.','A role grant does not automatically assign a student to a Guide. Use the HOD allocation workflow for that. PG Director and Dean research oversight covers all institutes in the current portal.'),
page('Set the institute submission window','Submission Window',[
 'Open Submission Window Control and select the intended Institute.',
 'Review Current Window Status and any previous records before making a change.',
 'Set Start Date & Time and End Date & Time. The end must be after the start.',
 'Click Save Submission Window and wait for the success result.',
 'Check the saved start and end times in Current Window Status. Confirm that the displayed dates match the intended local schedule.',
 'Verify students have access during the intended period and use Window Settings History to check earlier settings.'
],'dean-window','Submission window form and the current status panel.','The selected institute shows the intended saved dates and window status.','The window controls title submission availability. Check the saved display after editing dates, especially if the browser timezone differs from the intended schedule.'),
page('Publish an announcement','Announcements',[
 'Open Announcements Composer and enter a concise Title.',
 'Write the Message with the action, deadline and contact details that recipients need.',
 'Choose Target Role or All Roles, then Target College / Institute or All Institutes.',
 'Review both target selectors and the message before clicking Publish Announcement.',
 'Confirm the notice appears under Past Announcements with the intended target labels.',
 'If a notice must be removed, use its delete control and check the confirmation carefully; the interface states that deletion cannot be undone.'
],'dean-announcements','Announcement composer with role and institute targeting.','The notice appears in Past Announcements for the intended audience.','Announcements communicate information. They do not create assignments or contribute to assignment progress.'),
page('Review catalogue requests','Drug Requests',[
 'Open Drug Requests and filter to Pending items.',
 'Search for the item or student and click Review.',
 'Inspect the item type, name and justification. Check the catalogue to avoid duplicate entries.',
 'Enter a Review Note, including a reason if rejecting.',
 'Click Approve or Reject and verify the updated list status.'
],'drug-review','Drug or dosage-form decision dialog.','The saved decision is visible; approval adds the item to the catalogue.','Either authorized review path can act on these requests. Recheck the status if another reviewer may already have processed the item.'),support('Dean')]
GUIDES={'Student':student,'Guide':guide,'HOD':hod,'PG Director':pg,'Dean':dean}
for role,pages in GUIDES.items():
 doc=Document();sec=doc.sections[0];sec.page_width=Inches(8.27);sec.page_height=Inches(11.69);sec.top_margin=Inches(.55);sec.bottom_margin=Inches(.55);sec.left_margin=sec.right_margin=Inches(.65)
 for name in ['Normal','Title','Subtitle','Heading 1','Heading 2','Caption']:
  st=doc.styles[name];st.font.name='Arial';st.font.color.rgb=RGBColor(0,0,0)
 doc.styles['Normal'].font.size=Pt(10.5);doc.styles['Normal'].paragraph_format.space_after=Pt(6);doc.styles['Normal'].paragraph_format.line_spacing=1.12
 doc.styles['Title'].font.size=Pt(25);doc.styles['Heading 1'].font.size=Pt(18);doc.styles['Heading 1'].paragraph_format.space_after=Pt(8)
 doc.styles['Caption'].font.size=Pt(9);doc.styles['Caption'].font.italic=False
 doc.core_properties.title=f'PU FOP {role} User Guide';doc.core_properties.subject='Step by step portal workflows';doc.core_properties.author='PU FOP';doc.core_properties.keywords='training, sample data, role guide'
 footer=sec.footer.paragraphs[0];footer.alignment=2
 footer.add_run(f'PU FOP  |  {role} guide  |  ')
 fld=OxmlElement('w:fldSimple');fld.set(qn('w:instr'),'PAGE');footer._p.append(fld)
 for i,p in enumerate(pages):
  if i:doc.add_page_break()
  if i==0:
   doc.add_paragraph(f'PU FOP {role} User Guide','Title')
   doc.add_paragraph('Step by step workflows with screenshots  |  25 November 2026')
   doc.add_paragraph('Screenshots show the actual portal interface with sample data in a local training setup. Names, counts, dates and example records are illustrative.')
  doc.add_paragraph(f'{i+1}  {p["title"]}','Heading 1')
  pr=doc.add_paragraph();pr.add_run('Open: ').bold=True;pr.add_run(p['route'])
  for n,step in enumerate(p['steps'],1):
   pr=doc.add_paragraph();pr.paragraph_format.left_indent=Inches(.18);pr.paragraph_format.first_line_indent=Inches(-.18);pr.add_run(f'{n}. ').bold=True;pr.add_run(step)
  pr=doc.add_paragraph();pr.add_run('Check the result: ').bold=True;pr.add_run(p['check'])
  if p['note']:
   pr=doc.add_paragraph();pr.add_run('Remember: ').bold=True;pr.add_run(p['note'])
  path=fig(p['image']);im=Image.open(path);w,h=im.size
  # Keep images large enough to read without forcing a long screen onto one page.
  maxh=3.35 if i==0 else 5.25
  width=min(6.9,maxh*w/h)
  pr=doc.add_paragraph();pr.alignment=1;pr.paragraph_format.space_before=Pt(5);pr.paragraph_format.space_after=Pt(3)
  run=pr.add_run();inline=run.add_picture(str(path),width=Inches(width));inline._inline.docPr.set('descr',p['caption'])
  pr=doc.add_paragraph(f'Figure {i+1}  {p["caption"]}','Caption');pr.alignment=1
  # Keep picture and caption together.
  doc.paragraphs[-2].paragraph_format.keep_with_next=True
 for el in list(doc.styles.element.iter(qn('w:pBdr'))): el.getparent().remove(el)
 for el in list(doc.element.iter(qn('w:pBdr'))): el.getparent().remove(el)
 fname='PU-FOP-'+role.replace(' ','-')+'-Guide.docx';doc.save(OUT/fname)
 print(fname,len(pages),'tasks')
